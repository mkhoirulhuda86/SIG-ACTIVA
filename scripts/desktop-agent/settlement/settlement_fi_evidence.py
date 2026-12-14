"""Batch, read-only settlement evidence policy. Requires a verified SAP GUI transport."""
from datetime import date
from calendar import monthrange
import re

def order_key(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,12}", value):
        raise ValueError("INVALID_ORDER")
    return value.lstrip("0") or "0"

def exact_document(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9]{10}", value) is not None

def collect_fi_evidence(transport, orders, *, company, year, period, authorized_co):
    if company != "2000" or type(year) is not int or not 2000 <= year <= 2100 or type(period) is not int or not 1 <= period <= 12:
        raise ValueError("INVALID_FI_SCOPE")
    keys = {order_key(x): x for x in orders}
    if len(keys) != len(orders):
        raise ValueError("AMBIGUOUS_ORDER_SCOPE")
    if not isinstance(authorized_co, dict):
        raise ValueError("MISSING_CURRENT_CO_PROOF")
    for co, proof in authorized_co.items():
        if (not exact_document(co) or not isinstance(proof, dict)
            or (proof.get("company"), proof.get("year"), proof.get("period")) != (company, year, period)
            or not isinstance(proof.get("orders"), frozenset)
            or not proof["orders"] or not proof["orders"] <= keys.keys()):
            raise ValueError("INVALID_CURRENT_CO_PROOF")
    rows = {key: {"order": original, "status": "UNVERIFIED", "documents": []} for key, original in keys.items()}
    if not authorized_co:
        return {"rows": list(rows.values())}
    start, end = date(year, period, 1), date(year, period, monthrange(year, period)[1])
    candidates = {key: set() for key in keys}
    # One transport call = one SAP KOB1 execution and one Paste from Clipboard.
    for row in transport.kob1_batch(orders=tuple(keys.values()), controlling_area="SGG", start=start, end=end):
        if row.get("businessTransaction") != "KOAO" or row.get("postingDate") not in (start, end) and (
            type(row.get("postingDate")) is not date or not start <= row["postingDate"] <= end
        ):
            continue
        try:
            key = order_key(row.get("order"))
        except ValueError:
            continue
        # CO number must already be canonical, observed by SAP; no padding guessed here.
        co = row.get("coDocument")
        if key in candidates and exact_document(co) and key in authorized_co.get(co, {}).get("orders", ()):
            candidates[key].add(co)
    owners = {}
    for key, references in candidates.items():
        for co in references:
            owners.setdefault(co, []).append(key)
    for co, order_keys in owners.items():
        try:
            evidence = transport.accounting_documents(co_document=co, orders=tuple(keys[key] for key in order_keys),
                                                     company=company, year=year, period=period)
            if (evidence.get("coDocument"), evidence.get("company"), evidence.get("year"), evidence.get("period")) != (co, company, year, period):
                continue
            linked_orders = {order_key(x) for x in evidence.get("confirmedOrders", ())}
            entries = evidence.get("documents", ())
            fi = []
            rejected = False
            for doc in entries:
                if doc.get("kind") != "FI":
                    continue
                if not exact_document(doc.get("number")):
                    rejected = True
                    break
                if doc.get("source") == "ACCOUNTING_DOCUMENTS":
                    if doc.get("company") is not None or doc.get("fiscalYear") is not None:
                        rejected = True
                        break
                    fi.append(dict(number=doc["number"], fiscalYear=None, company=None, source="ACCOUNTING_DOCUMENTS"))
                elif doc.get("fiscalYear") == year and doc.get("company") == company:
                    fi.append(dict(number=doc["number"], fiscalYear=year, company=company))
                else:
                    rejected = True
                    break
            if rejected:
                continue
            confirmed_co = any(doc.get("kind") == "CO" and doc.get("number") == co for doc in entries)
            if not confirmed_co:
                continue
            for key in (set(order_keys) & linked_orders):
                if fi:
                    rows[key]["status"] = "FI_LINKED"
                    existing = {d["number"]: d for d in rows[key]["documents"] + fi}
                    rows[key]["documents"] = list(existing.values())
                elif rows[key]["status"] == "UNVERIFIED" and evidence.get("complete") is True:
                    rows[key]["status"] = "CO_ONLY"
        except Exception:
            # This lookup is supplemental evidence, never permission to rerun posting.
            continue
    return {"rows": list(rows.values())}

def attach_without_affecting_outcome(report, transport, orders, *, company, year, period, authorized_co):
    if report.get("status") not in {"ACTUAL_COMPLETED", "ACTUAL_EXCEPTION"}:
        return
    try:
        report["fiEvidence"] = collect_fi_evidence(transport, orders, company=company, year=year, period=period,
                                                  authorized_co=authorized_co)
    except Exception:
        # Keep pre-existing report untouched, including ACTUAL status and order count.
        return
