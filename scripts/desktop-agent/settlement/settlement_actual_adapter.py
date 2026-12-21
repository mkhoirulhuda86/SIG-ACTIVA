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

MAX_TEST_ROUNDS = 3
MAX_REPORTED_ERRORS = 500
MESSAGE_WINDOW = "Settlement: Display messages"
SENDER_LABEL = re.compile(r"Sender:\s*ORD\s+([0-9]{1,12})(?:\s.*)?", re.I)


def nodes(value):
    if isinstance(value, dict):
        if isinstance(value.get("Id"), str):
            yield value
        for item in value.values():
            yield from nodes(item)
    elif isinstance(value, list):
        for item in value:
            yield from nodes(item)


def user_area_message_rows(tree, scope, *, expected_errors, expected_terminations):
    """Exact classic dialog verified in ECC: sender header followed by its message rows."""
    require(type(expected_errors) is int and 0 <= expected_errors <= MAX_REPORTED_ERRORS
            and expected_terminations == 0, "KO8G_ERROR_SCOPE_UNVERIFIED")
    rows = defaultdict(dict)
    for item in nodes(tree):
        key = re.search(r"/wnd\[1\]/usr/lbl\[(1|5),([0-9]+)\]$", item["Id"])
        if key and item.get("Type") == "GuiLabel":
            x, y = map(int, key.groups())
            require(x not in rows[y], "KO8G_MESSAGE_LAYOUT_AMBIGUOUS")
            rows[y][x] = item
    def label(item):
        return str(item.get("Text") or item.get("DisplayedText") or "").strip()
    require(any(label(row.get(1, {})) == "Typ" and label(row.get(5, {})) == "Message text"
                for row in rows.values()), "KO8G_MESSAGE_HEADER_UNVERIFIED")
    sender = None
    errors = []
    for y in sorted(rows):
        row = rows[y]
        text = label(row.get(5, {}))
        severity = row.get(1, {})
        if text.lower().startswith("sender:"):
            match = SENDER_LABEL.fullmatch(text)
            sender = int(match[1]) if match else None
        if severity.get("IconName") == "S_LEDR" or str(severity.get("Tooltip", "")).strip().lower() == "error":
            require(severity.get("IconName") == "S_LEDR"
                    and str(severity.get("Tooltip", "")).strip().lower() == "error"
                    and text and not text.lower().startswith("sender:")
                    and sender in scope, "KO8G_MESSAGE_HAS_NO_VERIFIED_ORDER")
            errors.append({"order": str(sender).zfill(12), "message": text[:1000]})
    # SAP counts all messages, including ones not materialized on the visible page.
    # Never drop errors or guess associations if that total cannot be reconciled.
    require(len(errors) == expected_errors, "KO8G_MESSAGE_COUNT_INCOMPLETE")
    return errors


def status_snapshot(sap, path):
    return json.loads(sap.s.GetObjectTree(sap.f(path).Id,
        ["Id", "Type", "SubType", "Text", "DisplayedText", "Tooltip", "IconName"]))


def wait_ready(sap, phase, timeout=180):
    stop = time.monotonic() + timeout
    while sap.s.Busy:
        require(time.monotonic() < stop, "KO8G_"+phase+"_BUSY_TIMEOUT")
        time.sleep(0.15)


def read_classic_messages(sap, work, evidence_name, scope):
    i = sap.check(2)
    require((str(i.Program), int(i.ScreenNumber)) == ("SAPMSSY0",120)
            and sap.f("wnd[1]").Text == MESSAGE_WINDOW, "KO8G_MESSAGE_DIALOG_UNVERIFIED")
    tree = status_snapshot(sap, "wnd[1]")
    write_once(work/evidence_name, tree)
    count = sap.f("wnd[1]/tbar[0]/btn[17]")
    terminal = sap.f("wnd[1]/tbar[0]/btn[16]")
    require(str(count.IconName) == "S_LEDR" and str(terminal.IconName) == "N_CRIT"
            and re.fullmatch(r"[0-9]+",str(count.Text).strip())
            and re.fullmatch(r"[0-9]+",str(terminal.Text).strip()), "KO8G_MESSAGE_COUNTER_UNVERIFIED")
    return user_area_message_rows(tree, scope,expected_errors=int(count.Text),
                                  expected_terminations=int(terminal.Text))


def try_open_basic_messages(sap, tree):
    matches = set()
    for n in nodes(tree):
        cid = n["Id"]
        if "/wnd[0]/" not in cid or n.get("Type") not in ("GuiButton","GuiMenu"):
            continue
        for k in ("Tooltip", "Text", "DisplayedText"):
            text = re.sub(r"\s+\([a-z0-9+ -]+\)$", "", str(n.get(k, "")).strip().lower()).replace("&","")
            if text in {"messages","display messages","message log","messages for all objects"}:
                matches.add(cid)
    if len(matches) != 1:
        return False
    item = sap.f("wnd[0]/"+next(iter(matches)).split("/wnd[0]/",1)[1])
    if str(item.Type) == "GuiMenu":
        item.Select()
    elif str(item.Type) == "GuiButton":
        item.Press()
    else:
        return False
    wait_ready(sap, "OPEN_MESSAGES")
    return sap.s.Children.Count == 2


def return_test_selection(sap):
    if sap.s.Children.Count == 2:
        require(str(sap.check(2).Program) == "SAPMSSY0"
                and sap.f("wnd[1]").Text == MESSAGE_WINDOW, "KO8G_TEST_EXIT_DIALOG_UNVERIFIED")
        close = sap.f("wnd[1]/tbar[0]/btn[12]")
        require(str(close.Tooltip).strip().lower().startswith("cancel"), "KO8G_TEST_DIALOG_CLOSE_UNVERIFIED")
        close.Press()
        wait_ready(sap, "CLOSE_MESSAGES")
    i = sap.check()
    if str(i.Program) == "SAPLOBJ1_PROCESSING_LOG":
        require("basic list" in str(sap.f("wnd[0]").Text).lower(),"KO8G_TEST_RESULT_UNVERIFIED")
        back = sap.f("wnd[0]/tbar[0]/btn[3]")
        require(str(back.Tooltip).strip().lower().startswith("back"),"KO8G_TEST_RETURN_UNVERIFIED")
        back.Press()
        wait_ready(sap, "BACK_TO_SELECTION")
    sap.main(test_mode=True)


def run_test_pass(sap, work, orders, scope, attempt):
    require(not (work/"posting-ready.json").exists() and not (work/"posting-permit.json").exists(),
            "KO8G_TEST_STARTED_AFTER_POSTING_GRANT")
    sap.main(test_mode=True)
    require(bool(sap.f("wnd[0]/usr/chkLKO74-LIST").Selected),"KO8G_TEST_DETAIL_LIST_NOT_SELECTED")
    execute = sap.f("wnd[0]/tbar[1]/btn[8]")
    require(str(execute.Tooltip).startswith("Execute"), "KO8G_TEST_EXECUTE_UNVERIFIED")
    write_once(work/f"test-attempt-{attempt}.private.json",
               {"mode":"TEST_RUN","scope":scope,"orderCount":len(orders)})
    execute.Press()
    wait_ready(sap, "TEST_RESULT")
    target = {int(o) for o in orders}
    if sap.s.Children.Count == 2:
        errors = read_classic_messages(sap, work,f"ko8g-test-messages-{attempt}.private.json",target)
        # Zero observed errors on a modal is not affirmative proof of a passed Test Run.
        require(bool(errors), "KO8G_TEST_OUTCOME_UNVERIFIED")
    else:
        i = sap.check()
        if str(i.Program) != "SAPLOBJ1_PROCESSING_LOG" or "basic list" not in sap.f("wnd[0]").Text.lower():
            sb = sap.s.FindById("wnd[0]/sbar",False)
            if sb is not None:
                write_once(work/f"ko8g-test-status-{attempt}.private.json",
                           {"type":str(sb.MessageType),"id":str(sb.MessageId),
                            "number":str(sb.MessageNumber),"message":str(sb.Text)})
            raise Hold("KO8G_TEST_OUTCOME_UNVERIFIED")
        tree = status_snapshot(sap, "wnd[0]")
        write_once(work/f"ko8g-test-basic-{attempt}.private.json", tree)
        result = classify_basic_list(tree)
        if result == "TEST_PASSED":
            errors = []
        else:
            require(result == "TEST_EXCEPTION" and try_open_basic_messages(sap,tree),
                    "KO8G_TEST_OUTCOME_UNVERIFIED")
            errors = read_classic_messages(sap,work,f"ko8g-test-messages-{attempt}.private.json",target)
            require(bool(errors),"KO8G_TEST_OUTCOME_UNVERIFIED")
    return_test_selection(sap)
    return errors


def summary(candidate, successful, test_errors, actual_errors=()):
    skipped = sorted({str(int(v)).zfill(12) for v in test_errors})
    failed = sorted({str(int(v)).zfill(12) for v in actual_errors})
    require(len(skipped)+len(failed) <= MAX_REPORTED_ERRORS and not set(skipped)&set(failed),
            "KO8G_SUMMARY_NOT_RECONCILED")
    unresolved = None if successful is None else candidate - successful - len(skipped) - len(failed)
    require(unresolved is None or unresolved >= 0, "KO8G_SUMMARY_NOT_RECONCILED")
    return {"candidateCount":candidate,"successfulCount":successful,
            "skippedTestOrders":skipped,"failedPostingOrders":failed,"unresolvedCount":unresolved}


def digest_for(scope, orders):
    return hashlib.sha256(json.dumps({"scope":scope,"orders":sorted(map(int,orders))},
                                    separators=(",",":"),sort_keys=True).encode()).hexdigest()


def choose_posting_scope(sap, work, request, initial, trace, excluded):
    """Only positively tested orders are eligible. No permit is written here."""
    remaining = initial[:]
    original_variant = read(work/"variant-before.private.json")
    for attempt in range(1, MAX_TEST_ROUNDS+1):
        current=sap.read_variant()
        verify_saved(original_variant,current,remaining,request["company"],allow_company_change=True,trace=trace)
        sap.set_period(request)
        sap.f("wnd[0]/usr/chkLKO74-LIST").Selected=True
        failed = run_test_pass(sap,work,remaining,digest_for(request,remaining),attempt)
        if not failed:
            return remaining
        bad = {int(record["order"]) for record in failed}
        require(bad <= {int(v) for v in remaining} and len(excluded | bad) <= MAX_REPORTED_ERRORS,
                "KO8G_EXCLUSION_SCOPE_UNVERIFIED")
        # Persist all matched messages locally; only order IDs and counts go to Activa.
        write_once(work/f"test-exclusions-{attempt}.private.json",failed)
        excluded.update(bad)
        next_orders=[v for v in remaining if int(v) not in bad]
        if not next_orders:
            return []
        require(attempt < MAX_TEST_ROUNDS, "KO8G_TEST_ROUND_LIMIT")
        sap.save_orders(request["company"],remaining,next_orders,
                        previous_company=request["company"],force_clipboard=True)
        remaining=next_orders
    raise Hold("KO8G_TEST_OUTCOME_UNVERIFIED")

def close_posting_message_view(sap):
    try:
        if sap.s.Children.Count==2 and str(sap.check(2).Program)=="SAPMSSY0" \
                and sap.f("wnd[1]").Text==MESSAGE_WINDOW:
            close=sap.f("wnd[1]/tbar[0]/btn[12]")
            if str(close.Tooltip).strip().lower().startswith("cancel"):
                close.Press()
                wait_ready(sap, "CLOSE_ACTUAL_MESSAGES")
    except Exception:
        # An unexpected window must not lead to another Execute.
        pass


def execute_once(sap, work, job_id, digest, count, result_out=None, eligible_orders=None):
    # Uncheck only at the verified one-time posting boundary.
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
    if eligible_orders is not None:
        wait_ready(sap,"ACTUAL_RESULT")
    failed=[]
    tree=None
    if getattr(sap.s, "Children", None) is not None and sap.s.Children.Count == 2:
        i=sap.check(2)
        require(str(i.Program)=="SAPMSSY0" and int(i.ScreenNumber)==120
                and sap.f("wnd[1]").Text==MESSAGE_WINDOW,"KO8G_ACTUAL_OUTCOME_UNVERIFIED")
        try:
            failed=read_classic_messages(sap,work,"ko8g-actual-messages.private.json",
                                        {int(x) for x in (eligible_orders or [])})
        except Exception:
            # Preserve SAP's explicit error counter, without inventing order IDs.
            failed=[]
        bar=sap.f("wnd[1]/tbar[0]/btn[17]")
        explicit = str(bar.IconName)=="S_LEDR" and re.fullmatch(r"[0-9]+",str(bar.Text).strip()) and int(bar.Text)>0
        outcome="ACTUAL_EXCEPTION" if explicit else "ACTUAL_UNVERIFIED"
        close_posting_message_view(sap)
        try:
            i=sap.check()
            if str(i.Program)=="SAPLOBJ1_PROCESSING_LOG" and "basic list" in sap.f("wnd[0]").Text.lower():
                tree=status_snapshot(sap,"wnd[0]")
                write_once(work/"ko8g-actual-evidence.private.json",tree)
        except Exception:
            tree=None
    else:
        info=sap.check()
        require(str(info.Program)=="SAPLOBJ1_PROCESSING_LOG" and "basic list" in sap.f("wnd[0]").Text.lower(),
                "KO8G_ACTUAL_OUTCOME_UNVERIFIED")
        tree=status_snapshot(sap,"wnd[0]")
        write_once(work/"ko8g-actual-evidence.private.json",tree)
        outcome={"TEST_PASSED":"ACTUAL_COMPLETED","TEST_EXCEPTION":"ACTUAL_EXCEPTION"}.get(
            classify_basic_list(tree), "ACTUAL_UNVERIFIED")
        if outcome=="ACTUAL_EXCEPTION" and eligible_orders is not None:
            try:
                if try_open_basic_messages(sap,tree):
                    failed=read_classic_messages(sap,work,"ko8g-actual-messages.private.json",
                                                 {int(v) for v in eligible_orders})
            except Exception:
                failed=[]
            finally:
                close_posting_message_view(sap)
    if result_out is not None and outcome in ("ACTUAL_COMPLETED","ACTUAL_EXCEPTION"):
        try:
            result_out["processedOrders"]=basic_count(sap,tree,count) if tree is not None else None
        except Exception:
            result_out["processedOrders"]=None
        if eligible_orders is not None:
            result_out["_failedPostingOrders"]=sorted({row["order"] for row in failed})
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
    excluded=set()
    candidate_count=0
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
        candidate_count=len(orders)
        with trace.step("KO8G_TEST_GATE"):
            orders=choose_posting_scope(sap,args.work,request,orders,trace,excluded)
        if not orders:
            report.update(status="TEST_ALL_SKIPPED",orders=0,processedOrders=0,
                          orderSummary=summary(candidate_count,0,excluded))
            sap.command("/n")
            sap.home()
            return 0
        report["orders"]=len(orders)
        with trace.step("POSTING_PERMISSION"):
            # The existing permission protocol applies only to the tested eligible subset.
            manifest=digest_for(request,orders)
            write_once(args.work/"posting-ready.json",{"id":raw["id"],"manifest":manifest,"orderCount":len(orders)})
            read_permit(args.work,raw["id"],manifest)
        with trace.step("RECHECK_PM_SI"):
            verify_saved(read(args.work/"variant-before.private.json"),sap.read_variant(),orders,
                         request["company"],allow_company_change=True,trace=trace)
            sap.set_period(request)
        with trace.step("EXECUTE_KO8G"):
            report["status"]=execute_once(sap,args.work,raw["id"],manifest,len(orders),report,eligible_orders=orders)
        if report["status"] in ("ACTUAL_COMPLETED","ACTUAL_EXCEPTION"):
            failed=report.pop("_failedPostingOrders",[])
            success=report.get("processedOrders")
            if success is not None and success+len(failed)>len(orders):
                success=None
            if len(failed)+len(excluded)>MAX_REPORTED_ERRORS:
                failed=[]
            report["processedOrders"]=success
            report["orderSummary"]=summary(candidate_count,success,excluded,failed)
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
        if report["status"]=="HELD" and excluded and candidate_count>len(excluded):
            report.update(orders=0,processedOrders=0,orderSummary=summary(candidate_count,0,excluded))
        report.pop("_failedPostingOrders",None)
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
