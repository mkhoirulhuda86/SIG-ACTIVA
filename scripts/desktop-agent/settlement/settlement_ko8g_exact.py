"""Explicit reviewed layout for a live result's authoritative sender→CO document rows.

No production layout ships in code. This is not a parser for screenshots, saved
diagnostics, generic accounting document columns, or same-order historical items.
"""
import hashlib
import json
import re

from settlement_fi_evidence import exact_document, order_key

_FIELDS = {"kind","transaction","program","screen","window","title","grid","orderColumn","orderTitle","coColumn","coTitle"}


def require(ok):
    if not ok:
        raise ValueError("KO8G_EXACT_DETAIL_UNVERIFIED")


def reviewed_layout(config):
    envelope = config.get("ko8gReviewedDetail")
    if envelope is None:
        return None
    require(isinstance(envelope,dict) and set(envelope)=={"mapping","sha256"})
    mapping=envelope["mapping"]
    require(isinstance(mapping,dict) and set(mapping)==_FIELDS)
    digest=hashlib.sha256(json.dumps(mapping,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()
    require(isinstance(envelope["sha256"],str) and digest==envelope["sha256"])
    require(mapping["kind"]=="CURRENT_KO8G_SENDER_CO_DOCUMENT" and mapping["transaction"]=="KO8G")
    require(mapping["window"] in ("wnd[0]","wnd[1]") and str(mapping["screen"]).isdigit() and 0<int(mapping["screen"])<=9999)
    require(isinstance(mapping["program"],str) and re.fullmatch(r"[A-Z0-9_/]{3,40}",mapping["program"]))
    require(isinstance(mapping["grid"],str) and re.fullmatch(r"usr/[A-Za-z0-9_/\[\]:.%=-]{3,220}",mapping["grid"]))
    for key in ("orderColumn","coColumn"):
        require(isinstance(mapping[key],str) and re.fullmatch(r"[A-Z0-9_/%]{1,40}",mapping[key]))
    for key in ("title","orderTitle","coTitle"):
        require(isinstance(mapping[key],str) and 0<len(mapping[key])<=160 and mapping[key]==mapping[key].strip())
    require(mapping["orderColumn"]!=mapping["coColumn"] and mapping["orderTitle"]!=mapping["coTitle"])
    return mapping


def read_exact_rows(sap, active, detail_tree, mapping, orders):
    """Use a reviewed visible sender and CO doc column, never labels alone."""
    from settlement_current_detail import _properties
    require(not bool(sap.s.Busy) and active.Id.rsplit("/",1)[-1]==mapping["window"]
            and active.Text==mapping["title"] and sap.s.ActiveWindow.Id==active.Id)
    info=sap.check(2 if mapping["window"]=="wnd[1]" else 1)
    require(str(info.Transaction)==mapping["transaction"] and str(info.Program)==mapping["program"]
            and int(info.ScreenNumber)==int(mapping["screen"]))
    expected=active.Id+"/"+mapping["grid"]
    matches=[p for p in _properties(detail_tree) if p.get("Id")==expected
             and p.get("Type") in ("GuiGridView","GuiShell")]
    require(len(matches)==1)
    grid=sap.f(expected)
    require(grid.Id==expected and (str(grid.Type)=="GuiGridView" or str(getattr(grid,"SubType",""))=="GridView"))
    columns=list(grid.ColumnOrder)
    order_col,co_col=mapping["orderColumn"],mapping["coColumn"]
    for col,title in ((order_col,mapping["orderTitle"]),(co_col,mapping["coTitle"])):
        require(columns.count(col)==1 and str(grid.GetDisplayedColumnTitle(col)).strip()==title)
    allowed={order_key(order):order for order in orders}
    require(len(allowed)==len(orders) and "0" not in allowed)
    count=int(grid.RowCount)
    require(0<count<=min(500,len(allowed)))
    seen_orders,seen_docs=set(),set()
    rows=[]
    for i in range(count):
        raw_order=str(grid.GetCellValue(i,order_col)).strip()
        key=order_key(raw_order)
        co=str(grid.GetCellValue(i,co_col)).strip()
        require(key in allowed and key not in seen_orders and exact_document(co)
                and int(co)>0 and co not in seen_docs)
        seen_orders.add(key)
        seen_docs.add(co)
        rows.append({"order":allowed[key],"coDocument":co})
    return rows
