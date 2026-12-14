"""KO8G actual adapter; only a one-time authenticated worker grant permits Execute."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import re
import time
from settlement_current_detail import capture_with_deadline
from settlement_capture_arm import arm_for_scope
from settlement_ko8g_exact import reviewed_layout
from settlement_test_adapter import Sap, Hold, validate, require, extract_orders, write_once, KOC_SHA, classify_basic_list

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

def execute_once(sap, work, job_id, digest, count):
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
    tree=json.loads(sap.s.GetObjectTree(sap.f("wnd[0]").Id,["Id","Text","DisplayedText"]))
    write_once(work/"ko8g-actual-evidence.private.json",tree)
    return {"TEST_PASSED":"ACTUAL_COMPLETED","TEST_EXCEPTION":"ACTUAL_EXCEPTION"}.get(classify_basic_list(tree),
                                                                                                "ACTUAL_UNVERIFIED")

def run(args):
    raw=read(args.request)
    request=validate_actual(raw)
    require(args.work.is_absolute() and not args.work.exists() and args.work.parent.is_dir(),"WORK_DIRECTORY_NOT_FRESH")
    config=read(args.config)
    try:
        exact_detail_layout=reviewed_layout(config)
    except (KeyError,ValueError,TypeError):
        exact_detail_layout=None  # Invalid optional mapping cannot block financial settlement.
    require(config.get("allowActualRun") is True and request["company"]=="2000","ACTUAL_SCOPE_NOT_ARMED")
    source=Path(config["koc4Script"])
    profile=Path(config["sapProfile"])
    require(source.is_absolute() and source.is_file() and source.name=="Settlement_Uji_KOC4.vbs" and
            profile.is_absolute() and hashlib.sha256(source.read_bytes()).hexdigest()==KOC_SHA,"KOC4_ENGINE_UNVERIFIED")
    sap=Sap(read(profile));sap.home()
    args.work.mkdir()
    report={**request,"status":"HELD","orders":None,"artifacts":[]}
    report_persisted = False
    try:
        orders=extract_orders(args,request,source,report)
        if not orders:
            if str(sap.check().Transaction).upper()=="KOC4":
                sap.command("/n")
                sap.home()
            return 0
        sap.prepare(request,orders,args.work)
        # No order numbers leave the PC in the authorization request.
        manifest=hashlib.sha256(json.dumps({"scope":request,"orders":sorted(map(int,orders))},
                                          separators=(",",":"),sort_keys=True).encode()).hexdigest()
        write_once(args.work/"posting-ready.json",{"id":raw["id"],"manifest":manifest,"orderCount":len(orders)})
        read_permit(args.work,raw["id"],manifest)
        sap.set_period(request)
        report["status"]=execute_once(sap,args.work,raw["id"],manifest,len(orders))
        if report["status"] in ("ACTUAL_COMPLETED","ACTUAL_EXCEPTION"):
            # Keep the exact KOC4 input scope for the same-job FI reader, locally.
            # Basic List has not yet supplied verified per-order CO document keys.
            # Never turn a generic number, or a month-matching KOB1 row, into proof.
            try:
                write_once(args.work/"fi-scope.private.json",
                           {"jobId":raw["id"],"manifest":manifest,"company":request["company"],
                            "year":request["year"],"period":request["period"],"orderIds":orders,
                            "provenance":"UNVERIFIED","currentCo":[]})
            except OSError:
                pass  # An optional FI artifact must not change the settlement outcome.
            # Explicit opt-in diagnostic for a legitimate next run. Preserving
            # terminal outcome first ensures capture never creates a replay.
            diagnostic_arm=arm_for_scope(config.get("ko8gDetailCaptureArm"),request)
            if diagnostic_arm is not None or exact_detail_layout is not None:
                write_once(args.work/"result.json", {k: v for k, v in report.items() if k != "artifacts"})
                report_persisted = True
                capture_with_deadline(args.work, profile, raw["id"], manifest, exact_detail_layout, diagnostic_arm)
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
        if not report_persisted:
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
