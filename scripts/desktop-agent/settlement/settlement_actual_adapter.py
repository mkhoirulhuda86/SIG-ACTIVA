"""KO8G actual adapter; only a one-time authenticated worker grant permits Execute."""
from __future__ import annotations
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import time
from settlement_test_adapter import Sap, Hold, JobTrace, validate, require, write_once, classify_basic_list, COMPANIES, verify_saved

def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def validate_actual(value):
    require(isinstance(value, dict) and set(value)=={"id","mode","company","year","period"}, "INVALID_ACTUAL_SCOPE")
    require(value["mode"]=="ACTUAL_RUN" and isinstance(value["id"],str) and
            re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", value["id"]), "INVALID_ACTUAL_SCOPE")
    scope=validate({**{k:value[k] for k in ("company","year","period")},"mode":"TEST_RUN"})
    return {**scope,"mode":"ACTUAL_RUN"}

def read_permit(work, job_id, digest):
    end=time.monotonic()+75
    p=work/"posting-permit.json"
    while time.monotonic()<end and not p.exists():
        time.sleep(0.2)
    require(p.is_file(), "ACTUAL_PERMIT_NOT_RECEIVED")
    require(read(p)=={"id":job_id,"manifest":digest,"authorized":True}, "ACTUAL_PERMIT_SCOPE_MISMATCH")

def allowed_companies(config):
    values=config.get("actualCompanies",["2000"])
    require(isinstance(values,list) and values and
            all(isinstance(v,str) and v in COMPANIES for v in values), "ACTUAL_COMPANY_CONFIG_INVALID")
    return set(values)

def basic_count(sap, tree, prepared):
    """Read only the explicit Basic List Processing category / Number result."""
    found = []
    cells = defaultdict(list)
    def normalized(text):
        return " ".join(str(text or "").lower().split())
    def as_count(text):
        txt = str(text or "").strip()
        if not re.fullmatch(r"\d+|\d{1,3}(?:[.,]\d{3})+",txt):
            return None
        return int(txt.replace(".","").replace(",",""))
    def props(node):
        if isinstance(node,dict):
            if "Id" in node:
                yield node
            for value in node.values():
                yield from props(value)
        elif isinstance(node,list):
            for item in node:
                yield from props(item)
    for p in props(tree):
        cid=p.get("Id","")
        if not isinstance(cid,str) or "/wnd[0]/" not in cid:
            continue
        classic=re.fullmatch(r"(.+)/(?:lbl|txt|ctxt|btn)[^/\[]*\[(\d+),(\d+)\]", cid)
        if classic:
            text=p.get("DisplayedText") or p.get("Text")
            if normalized(text):
                cells[(classic[1],int(classic[3]))].append((int(classic[2]),text))
        if p.get("SubType")=="GridView" or p.get("Type")=="GuiGridView":
            try:
                g=sap.f("wnd[0]/"+cid.split("/wnd[0]/",1)[1])
                if not 0<g.RowCount<=min(g.VisibleRowCount,100):
                    continue
                headers={}
                for col in g.ColumnOrder:
                    for title in g.GetColumnTitles(col):
                        key=normalized(title)
                        if key:
                            headers.setdefault(key,set()).add(col)
                category=headers.get("processing category",set())
                number=headers.get("number",set())
                if len(category)!=1 or len(number)!=1:
                    continue
                for row in range(g.RowCount):
                    if normalized(g.GetCellValue(row,next(iter(category))))=="settlement executed":
                        found.append(as_count(g.GetCellValue(row,next(iter(number)))))
            except (TypeError,ValueError,AttributeError,OSError):
                continue
    # Classic lists expose label/number cells on a shared row and known header columns.
    for (container,y),row in cells.items():
        category=[x for x,text in row if normalized(text)=="processing category"]
        number=[x for x,text in row if normalized(text)=="number"]
        if len(category)!=1 or len(number)!=1:
            continue
        for (other,z), values in cells.items():
            if other!=container or z<=y:
                continue
            if any(x==category[0] and normalized(text)=="settlement executed" for x,text in values):
                numbers=[as_count(text) for x,text in values if x>=number[0] and as_count(text) is not None]
                if len(numbers)==1:
                    found.append(numbers[0])
    distinct=set(found)
    if len(distinct)!=1:
        return None
    value=next(iter(distinct))
    return value if value is not None and 0<=value<=prepared else None

def test_error_rows(sap, tree, orders):
    """Read only attributable rows from a completely visible, verified grid.

    Missing detail is not a clean test. Do not guess order/message associations
    from positions or text in different columns or SAP screens.
    """
    scope={int(v) for v in orders}
    found=[]
    def nodes(value):
        if isinstance(value,dict):
            if "Id" in value:
                yield value
            for x in value.values():
                yield from nodes(x)
        elif isinstance(value,list):
            for x in value:
                yield from nodes(x)
    def norm(v):
        return " ".join(str(v or "").strip().lower().split())
    for n in nodes(tree):
        cid=n.get("Id","")
        if not isinstance(cid,str) or "/wnd[0]/" not in cid:
            continue
        if n.get("Type")!="GuiGridView" and n.get("SubType")!="GridView":
            continue
        try:
            g=sap.f("wnd[0]/"+cid.split("/wnd[0]/",1)[1])
            if not 0<g.RowCount<=min(g.VisibleRowCount,500):
                continue
            cols={}
            for col in g.ColumnOrder:
                names={norm(v) for v in g.GetColumnTitles(col)}
                if norm(col)=="aufnr" or names & {"order","order number","order no."}:
                    cols.setdefault("order",set()).add(col)
                if names & {"message","message text","error message"}:
                    cols.setdefault("message",set()).add(col)
                if norm(col) in {"msgty","msgtyp"} or names & {"message type","severity"}:
                    cols.setdefault("severity",set()).add(col)
            if any(len(cols.get(k,()))!=1 for k in ("order","message")):
                continue
            order=next(iter(cols["order"]))
            message=next(iter(cols["message"]))
            sev=cols.get("severity",set())
            severity=next(iter(sev)) if len(sev)==1 else None
            if order==message or severity in (order,message):
                continue
            for i in range(g.RowCount):
                number=str(g.GetCellValue(i,order) or "").strip()
                text=str(g.GetCellValue(i,message) or "").strip()
                if re.fullmatch(r"[0-9]{1,12}",number) and int(number) in scope and text:
                    level=norm(g.GetCellValue(i,severity)) if severity is not None else ""
                    row={"order":number,"message":text[:1000],
                         "kind":"ERROR" if level in {"e","a","x","error","abort"} else "UNVERIFIED_SEVERITY"}
                    if row not in found:
                        found.append(row)
                        if len(found)>=500:
                            return found
        except Exception:
            # This evidence is optional; never interpret parser/COM failure as clearance.
            continue
    return found

def test_gate(sap, work, orders, manifest):
    """The posting permit must not exist when this simulation starts."""
    require(not (work/"posting-ready.json").exists() and
            not (work/"posting-permit.json").exists(),"KO8G_TEST_STARTED_AFTER_POSTING_GRANT")
    sap.main(test_mode=True)
    require(bool(sap.f("wnd[0]/usr/chkLKO74-LIST").Selected),"KO8G_TEST_DETAIL_LIST_NOT_SELECTED")
    execute=sap.f("wnd[0]/tbar[1]/btn[8]")
    require(str(execute.Tooltip).startswith("Execute"),"KO8G_TEST_EXECUTE_UNVERIFIED")
    write_once(work/"test-attempt.private.json",{"mode":"TEST_RUN","manifest":manifest,"orders":len(orders)})
    execute.Press()
    info=sap.check()
    require(str(info.Program)=="SAPLOBJ1_PROCESSING_LOG" and
            "Basic list" in sap.f("wnd[0]").Text,"KO8G_TEST_OUTCOME_UNVERIFIED")
    tree=json.loads(sap.s.GetObjectTree(sap.f("wnd[0]").Id,["Id","Type","SubType","Text","DisplayedText"]))
    write_once(work/"ko8g-test-evidence.private.json",tree)
    status=classify_basic_list(tree)
    if status=="TEST_EXCEPTION":
        rows=test_error_rows(sap,tree,orders)
        write_once(work/"ko8g-test-messages.private.json",{
            "manifest":manifest,"status":status,"detailsComplete":False,
            "messageDetail":"ROWS_OBSERVED" if rows else "ORDER_MESSAGE_NOT_AVAILABLE",
            "orderMessages":rows})
        raise Hold("KO8G_TEST_EXCEPTION_BEFORE_POSTING")
    require(status=="TEST_PASSED","KO8G_TEST_OUTCOME_UNVERIFIED")
    # This is the same session and verified Basic List, not a new SAP transaction.
    btn=sap.f("wnd[0]/tbar[0]/btn[3]")
    require(str(btn.Tooltip).strip().lower().startswith("back"),"KO8G_TEST_RETURN_UNVERIFIED")
    btn.Press()
    sap.main(test_mode=True)

def execute_once(sap, work, job_id, digest, count, result_out=None):
    # Verify again at the last moment, before changing the checkbox.
    sap.main()
    btn=sap.f("wnd[0]/tbar[1]/btn[8]")
    require(str(btn.Tooltip).startswith("Execute"),"KO8G_EXECUTE_UNVERIFIED")
    write_once(work/"actual-attempt.private.json",{"job":job_id,"manifest":digest,"orders":count})
    field=sap.f("wnd[0]/usr/chkLKO74-TESTLAUF")
    field.Selected=False
    sap.main(test_mode=False)
    btn=sap.f("wnd[0]/tbar[1]/btn[8]")
    require(str(btn.Tooltip).startswith("Execute"),"KO8G_EXECUTE_UNVERIFIED")
    btn.Press()
    info=sap.check()
    require(str(info.Program)=="SAPLOBJ1_PROCESSING_LOG" and "Basic list" in sap.f("wnd[0]").Text,
            "KO8G_ACTUAL_OUTCOME_UNVERIFIED")
    tree=json.loads(sap.s.GetObjectTree(sap.f("wnd[0]").Id,["Id","Type","SubType","Text","DisplayedText"]))
    write_once(work/"ko8g-actual-evidence.private.json",tree)
    outcome={"TEST_PASSED":"ACTUAL_COMPLETED","TEST_EXCEPTION":"ACTUAL_EXCEPTION"}.get(
        classify_basic_list(tree), "ACTUAL_UNVERIFIED")
    if result_out is not None and outcome in ("ACTUAL_COMPLETED","ACTUAL_EXCEPTION"):
        try:
            result_out["processedOrders"]=basic_count(sap,tree,count)
        except Exception:
            # A supplementary count failure must not alter the posting outcome or retry Execute.
            result_out["processedOrders"]=None
    return outcome

def extract_parallel(sap, request, profile, work, report):
    from settlement_koc4_parallel import run as read_batches, validate_result
    result=read_batches(request["company"],request["year"],request["period"],profile,str(sap.s.Id))
    summary={k:v for k,v in result.items() if k!="orders"}
    write_once(work/"koc4-parallel.private.json",summary)
    try:
        orders=validate_result(result)
    except RuntimeError as exc:
        reason=result.get("status")
        if reason == "SAP_PARALLEL_SESSIONS_NOT_CLEAN":
            raise Hold(reason) from exc
        raise Hold(str(exc)) from exc
    sap.home()
    report["orders"]=len(orders)
    if not orders:
        report["status"]="NO_ORDERS"
    else:
        period=f'{request["year"]}{request["period"]:02d}'
        artifact=work/f'KOC4_Orders_{request["company"]}_{period}.txt'
        with artifact.open("x",encoding="utf-8") as f:
            f.write("\n".join(orders)+"\n")
        report["artifacts"]=[artifact.name]
    return orders

def run(args):
    raw=read(args.request)
    request=validate_actual(raw)
    require(args.work.is_absolute() and not args.work.exists() and args.work.parent.is_dir(),"WORK_DIRECTORY_NOT_FRESH")
    trace=JobTrace(args.work.with_name(args.work.name+".adapter-trace.jsonl"))
    with trace.step("LOCAL_PREFLIGHT"):
        config=read(args.config)
        require(config.get("allowActualRun") is True and request["company"] in allowed_companies(config),"ACTUAL_SCOPE_NOT_ARMED")
        profile=Path(config["sapProfile"])
        require(profile.is_absolute() and profile.is_file(),"SAP_PROFILE_UNAVAILABLE")
    with trace.step("SAP_READY"):
        sap=Sap(read(profile));sap.home()
        sap.job_trace=trace
        args.work.mkdir()
    report={**request,"status":"HELD","orders":None,"processedOrders":None,"artifacts":[]}
    try:
        with trace.step("KOC4"):
            orders=extract_parallel(sap,request,profile,args.work,report)
        if not orders:
            if str(sap.check().Transaction).upper()=="KOC4":
                sap.command("/n")
                sap.home()
            report["processedOrders"]=0
            return 0
        with trace.step("PREPARE_KO8G"):
            sap.prepare(request,orders,args.work,allow_company_change=True,force_clipboard=True,from_home=True)
        # Bind the dry run and subsequent production permit to the same job data.
        manifest=hashlib.sha256(json.dumps({"scope":request,"orders":sorted(map(int,orders))},
                                          separators=(",",":"),sort_keys=True).encode()).hexdigest()
        with trace.step("KO8G_TEST_GATE"):
            test_gate(sap,args.work,orders,manifest)
        with trace.step("RECHECK_TESTED_SCOPE"):
            verify_saved(read(args.work/"variant-before.private.json"),sap.read_variant(),orders,
                         request["company"],allow_company_change=True,trace=trace)
            sap.set_period(request)
            require(bool(sap.f("wnd[0]/usr/chkLKO74-LIST").Selected),"KO8G_TEST_DETAIL_LIST_NOT_SELECTED")
        with trace.step("POSTING_PERMISSION"):
            write_once(args.work/"posting-ready.json",{"id":raw["id"],"manifest":manifest,"orderCount":len(orders)})
            read_permit(args.work,raw["id"],manifest)
        with trace.step("RECHECK_PM_SI"):
            verify_saved(read(args.work/"variant-before.private.json"),sap.read_variant(),orders,
                         request["company"],allow_company_change=True,trace=trace)
            sap.set_period(request)
        with trace.step("EXECUTE_KO8G"):
            report["status"]=execute_once(sap,args.work,raw["id"],manifest,len(orders),report)
        if report["status"] in ("ACTUAL_COMPLETED","ACTUAL_EXCEPTION"):
            # Evidence is written already. A navigation error must not cause a second Execute.
            try:
                sap.command("/n")
                sap.home()
            except Exception:
                report["reason"]="SAP_RETURN_HOME_REQUIRED"

        return 0 if report["status"]=="ACTUAL_COMPLETED" else 2
    except Exception as exc:
        report["reason"]=str(exc) if isinstance(exc,Hold) else "SAP_OR_LOCAL_FAILURE_"+re.sub("[^A-Z0-9_]","_",type(exc).__name__.upper())
        return 2
    finally:
        if (args.work/"posting-permit.json").exists() and report["status"]=="HELD":
            report["status"]="ACTUAL_UNVERIFIED"
        report.pop("artifacts",None)
        report["lastStage"]=trace.last_stage()
        with trace.step("RESULT_LOCAL"):
            write_once(args.work/"result.json",report)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("request","config","work"):
        parser.add_argument("--"+name,required=True,type=Path)
    try:
        return run(parser.parse_args())
    except Hold as e:
        print(str(e))
        return 2

if __name__=="__main__":
    raise SystemExit(main())
