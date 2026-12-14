"""Read-only same-job FI worker. Never opens KO8G or obtains a posting permit."""
import argparse
import hashlib
import json
from pathlib import Path

from settlement_fi_after_complete import authorize_exact_current_co
from settlement_fi_evidence import collect_fi_evidence, order_key


def evidence_for_job(bundle, transport_factory):
    scope = {k: bundle[k] for k in ("jobId", "company", "year", "period", "manifest")}
    if (scope["company"] != "2000" or type(scope["year"]) is not int
        or not 2000 <= scope["year"] <= 2099 or type(scope["period"]) is not int
        or not 1 <= scope["period"] <= 12):
        raise ValueError("FI_JOB_SCOPE")
    orders = bundle["orderIds"]
    if not isinstance(orders, list) or not orders:
        raise ValueError("FI_JOB_ORDERS")
    ids = {order_key(v): v for v in orders}
    if len(ids) != len(orders) or "0" in ids:
        raise ValueError("FI_JOB_ORDERS")
    posting = {k: scope[k] for k in ("company", "year", "period")}
    posting["mode"] = "ACTUAL_RUN"
    digest = hashlib.sha256(json.dumps({"scope":posting,"orders":sorted(map(int,orders))},
                                      separators=(",",":"),sort_keys=True).encode()).hexdigest()
    if digest != scope["manifest"]:
        raise ValueError("FI_JOB_MANIFEST")
    authorized = {}
    if bundle.get("provenance") == "EXACT_KO8G_EXECUTION":
        authorized = authorize_exact_current_co(scope, ids, [], [],
            {**scope, "source":"EXACT_KO8G_EXECUTION", "rows":bundle["currentCo"]})
    options = {k:scope[k] for k in ("company","year","period")}
    if not authorized:
        return collect_fi_evidence(None, orders, authorized_co={}, **options)
    transport = transport_factory(authorized)
    try:
        return collect_fi_evidence(transport, orders, authorized_co=authorized, **options)
    finally:
        try:
            transport.restore()
        except Exception:
            pass  # A recovery failure cannot change an already-persisted KO8G outcome.


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scope",type=Path,required=True)
    parser.add_argument("--profile",type=Path,required=True)
    args=parser.parse_args()
    def for_sap(authorized):
        from settlement_fi_popup import PopupOnlyFI
        from settlement_test_adapter import Sap
        return PopupOnlyFI(Sap(json.loads(args.profile.read_text(encoding="utf-8-sig"))),
                           exact_co_scope=authorized)
    print(json.dumps(evidence_for_job(json.loads(args.scope.read_text(encoding="utf-8-sig")),for_sap)))
