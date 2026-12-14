"""Fast read-only Accounting Documents popup. Exact provenance is mandatory outside a local audit."""
from settlement_fi_sap_transport import ReadOnlyFI, require, digits, scope_key, MAIN, POP

def parse_popup_rows(raw_rows, expected_co):
    typed=[]
    controlling=set()
    for label,value in raw_rows:
        kind=str(label).strip().casefold()
        if kind not in {"accounting document","controlling document"}:
            # An unfamiliar real document row makes this snapshot incomplete.
            # Never conclude CO_ONLY from a localized/unrecognized FI label.
            require(not str(value).strip())
            continue
        number=digits(value)
        require(len(number)==10)
        if kind=="controlling document":
            controlling.add(number)
        else:
            typed.append({"kind":"FI","number":number,"source":"ACCOUNTING_DOCUMENTS",
                          "company":None,"fiscalYear":None})
    require(controlling=={expected_co})
    return [{"kind":"CO","number":expected_co}]+typed

def require_current_kob1_row(grid,index,order,co_document,company,year,period):
    # Grid selection may have changed after the scoped list read. Recheck the
    # exact sender, fiscal scope and CO document on the current live row.
    columns=set(grid.ColumnOrder)
    require({"AUFNR","BUKRS","GJAHR","PERIO","BELNR","VRGNG","BUDAT"}<=columns)
    require(0<=index<grid.RowCount)
    cell=lambda key: str(grid.GetCellValue(index,key)).strip()
    require(cell("VRGNG")=="KOAO" and digits(cell("BELNR")).zfill(10)==co_document and
            scope_key(cell("AUFNR"))==scope_key(order) and cell("BUKRS")==company and
            int(cell("GJAHR"))==year and int(cell("PERIO"))==period)
    if "KOKRS" in columns:
        require(cell("KOKRS").upper()=="SGG")


class PopupOnlyFI(ReadOnlyFI):
    def __init__(self,sap,*,exact_co_scope=None,historical_count_only=False,timeout=45):
        super().__init__(sap,timeout=timeout)
        # A diagnostic read can show counts and timing, but is not reportable evidence.
        require(historical_count_only or isinstance(exact_co_scope,dict))
        self.exact_co_scope=exact_co_scope
        self.historical_count_only=historical_count_only
        self.observations=[]
    def accounting_documents(self,*,co_document,orders,company,year,period):
        if not self.historical_count_only:
            approved=self.exact_co_scope.get(co_document)
            require(approved=={"company":company,"year":year,"period":period,
                               "orders":frozenset(scope_key(x) for x in orders)})
        grid=self.ready_grid()
        index=self.grid_rows[co_document][scope_key(orders[0])]
        require_current_kob1_row(grid,index,orders[0],co_document,company,year,period)
        grid.SetCurrentCell(index,"BELNR")
        grid.SelectedRows=str(index)
        grid.DoubleClickCurrentCell()
        self.check()
        menu=self.f("wnd[0]/mbar/menu[4]/menu[0]")
        require(str(menu.Type)=="GuiMenu" and str(menu.Text).strip().casefold()=="accounting documents")
        menu.Select()
        popup=self.ready_grid(POP,windows=2)
        require({"OTEXT","DOCNR"}<=set(popup.ColumnOrder))
        try:
            entries=parse_popup_rows([(popup.GetCellValue(i,"OTEXT"),popup.GetCellValue(i,"DOCNR"))
                                      for i in range(popup.RowCount)],co_document)
        finally:
            self.f("wnd[1]").Close()
        self.check()
        self.press("wnd[0]/tbar[0]/btn[3]","Back")
        self.check()
        require(self.f(MAIN).SubType=="GridView")
        if self.historical_count_only:
            self.observations.append((len(orders),len({x["number"] for x in entries if x["kind"]=="FI"})))
            # Diagnostic results cannot be converted to reportable FI_LINKED rows.
            return {}
        return dict(coDocument=co_document,company=company,year=year,period=period,
                    confirmedOrders=orders,complete=True,documents=entries)
