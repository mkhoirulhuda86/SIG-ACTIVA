"""Desktop FI follow-up policy; no process launch, SAP or network on import."""
from __future__ import annotations
import re
import uuid
from settlement_fi_evidence import exact_document, order_key
from settlement_fi_scope_delta import exact_co_delta

def _require(ok, msg):
    if not ok: raise ValueError(msg)

def bind_ack(ack, request, posting_manifest, all_orders, terminal_outcome):
    """Accept a separate report grant only after server accepts actual completion."""
    _require(terminal_outcome in {"ACTUAL_COMPLETED","ACTUAL_EXCEPTION"}, "ACTUAL_OUTCOME_NOT_REPORTABLE")
    _require(isinstance(ack,dict) and ack.get("status")=="DONE",
             "COMPLETE_ACK_MISSING")
    _require(isinstance(request.get("jobId"),str) and str(uuid.UUID(request["jobId"]))==request["jobId"],
             "BAD_JOB")
    _require(isinstance(posting_manifest,str) and re.fullmatch("[a-f0-9]{64}",posting_manifest), "BAD_MANIFEST")
    ids={order_key(x):x for x in all_orders}
    _require(len(ids)==len(all_orders) and len(ids)>0, "BAD_ORDER_SET")
    scope={key: request[key] for key in ("jobId","company","year","period")}
    _require(scope["company"]=="2000" and type(scope["year"]) is int and 2000<=scope["year"]<=2099 and
             type(scope["period"]) is int and 1<=scope["period"]<=12, "BAD_SCOPE")
    expected={**scope,"manifest":posting_manifest,"orderCount":len(ids)}
    receipt=ack.get("fiReceipt")
    _require(isinstance(receipt,str) and re.fullmatch("[a-f0-9]{64}",receipt),"BAD_FI_RECEIPT")
    return expected, receipt, ids

def authorize_exact_current_co(scope, ids, before, after, proof):
    """Conservative association requires independent SAP-side exclusivity or direct run IDs.

    The current desktop Local mutex alone is NOT independent SAP-side proof.
    Candidate callers must leave proof absent until authoritative protection/IDs exist.
    """
    if not isinstance(proof,dict): return {}
    if any(proof.get(k)!=scope[k] for k in ("company","year","period","jobId","manifest")): return {}
    if proof.get("source")=="EXACT_KO8G_EXECUTION":
        result={}
        seen_orders=set()
        for row in proof.get("rows",()):
            key=order_key(row["order"])
            co=row.get("coDocument")
            if key not in ids or key in seen_orders or not exact_document(co) or co in result:
                raise ValueError("AMBIGUOUS_DIRECT_RUN_PROOF")
            seen_orders.add(key)
            result[co]={"company":scope["company"],"year":scope["year"],"period":scope["period"],
                        "orders":frozenset({key})}
        return result
    if proof.get("source")=="SAP_EXCLUSIVE_SCOPE" and isinstance(proof.get("sapLease"),str):
        return exact_co_delta(before,after,orders=list(ids.values()),company=scope["company"],
                              year=scope["year"],period=scope["period"],lease=proof["sapLease"],
                              manifest=scope["manifest"])
    return {}

def build_report(scope, receipt, ids, report, authorized):
    """No positive row without association from an authoritative CO key."""
    orders_authorized={order for link in authorized.values() for order in link["orders"]}
    rows=[]
    seen=set()
    for row in report.get("rows",[]):
        key=order_key(row["order"])
        status=row["status"]
        if key not in ids or key in seen or status not in {"FI_LINKED","CO_ONLY","UNVERIFIED"}:
            raise ValueError("BAD_REPORT_ROW")
        seen.add(key)
        documents=row["documents"]
        if not isinstance(documents,list) or (status=="FI_LINKED")!=bool(documents):
            raise ValueError("BAD_REPORT_DOCS")
        if status!="UNVERIFIED" and key not in orders_authorized:
            # Intentionally retain status, but as unresolved, with no FI leakage.
            status,documents="UNVERIFIED",[]
        rows.append({"order":ids[key],"status":status,"documents":documents})
    return {"protocol":1,"action":"fiEvidence","jobId":scope["jobId"],"manifest":scope["manifest"],"fiReceipt":receipt,"orderIds":list(ids.values()),"fiEvidence":{"rows":rows}}
