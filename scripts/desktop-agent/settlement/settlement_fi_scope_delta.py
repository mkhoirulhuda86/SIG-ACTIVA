"""Pure replay proof; operational provenance still must be verified by the runner."""
from settlement_fi_evidence import exact_document, order_key

def exact_co_delta(before,after,*,orders,company,year,period,lease,manifest):
    """Accept only comparable complete snapshots and one novel CO key per order.
    Caller must capture immediately around the *same* authorized Execute using
    the exclusive SAP lease, preserve actual outcome independently, and exclude
    competing postings. A delta alone is not proof of ownership across devices.
    """
    scope={"company":company,"year":year,"period":period,"lease":lease,"manifest":manifest}
    if company!="2000" or not lease or not manifest:
        raise ValueError("INVALID_SCOPE")
    if any(s.get("scope")!=scope or s.get("complete") is not True for s in (before,after)):
        raise ValueError("SNAPSHOT_INCOMPARABLE")
    wanted=set(map(order_key,orders))
    if len(wanted)!=len(orders):
        raise ValueError("AMBIGUOUS_ORDER_SCOPE")
    def validate(result):
        rows={}
        for order,refs in result["byOrder"].items():
            key=order_key(order)
            if key in rows or not isinstance(refs,(list,tuple)) or any(not exact_document(n) for n in refs):
                raise ValueError("BAD_SNAPSHOT_ROWS")
            rows[key]=set(refs)
        if wanted!=set(rows):
            raise ValueError("SNAPSHOT_ORDER_COVERAGE")
        return rows
    old,new=validate(before),validate(after)
    eligible={}
    by_new={}
    previously_seen=set().union(*old.values())
    for order in wanted:
        delta=new[order]-old[order]
        for co in delta:
            by_new.setdefault(co,set()).add(order)
        if old[order]<=new[order] and len(delta)==1:
            co,=delta
            if co not in previously_seen:
                eligible[order]=co
    return {co:dict(company=company,year=year,period=period,orders=frozenset([order]))
            for order,co in eligible.items() if by_new[co]=={order}}
