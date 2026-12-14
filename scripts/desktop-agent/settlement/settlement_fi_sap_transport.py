"""Read-only KOB1 transport. Posting and exact-run proof live outside this transport."""
import re
from datetime import datetime
from time import monotonic
from settlement_test_adapter import Sap, sap_clipboard
from settlement_fi_sap_ready import wait_for_grid, wait_until_ready
from settlement_fi_area import continue_kob1_entry

MAIN="wnd[0]/usr/cntlGRID1/shellcont/shell/shellcont[1]/shell"
POP="wnd[1]/usr/cntlCONTAINER/shellcont/shell"
LAY="wnd[1]/usr/tabsG_TS_ALV/tabpALV_M_R1/ssubSUB_DYN0510:SAPLSKBH:0620/"
def require(ok):
    if not ok: raise RuntimeError("FI_READ_ONLY_STATE_UNVERIFIED")
def digits(s):
    s=str(s).strip()
    require(re.fullmatch(r"[0-9]{1,10}",s))
    return s
def scope_key(s):
    return str(s).strip().lstrip("0")
def parse_date(s):
    return datetime.strptime(str(s).strip(),"%d.%m.%Y").date()
class ReadOnlyFI:
    def __init__(self,sap,timeout=75):
        self.sap=sap
        self.s=sap.s
        self.f=sap.f
        self.deadline=monotonic()+timeout
        self.grid_rows={}
        self.can_unwind=False
    def check(self,tx="KOB1",windows=1):
        return wait_until_ready(self.sap,tx,windows,self.deadline)
    def ready_grid(self, ident=MAIN, windows=1):
        return wait_for_grid(self.sap,"KOB1",windows,ident,self.deadline)
    def press(self,ident,label):
        b=self.f(ident)
        require(b.Type=="GuiButton" and str(b.Tooltip).startswith(label))
        b.Press()
    def ensure_kob1_document_layout(self,grid):
        # This installation does not always offer KOKRS as an ALV column. If there
        # was an SGG entry modal it was handled by the guarded KOB1 entry code;
        # otherwise continue without opening a second area screen. Evidence is
        # independently bound to the approved run's exact CO keys in PopupOnlyFI.
        needed={"BELNR":"Document Number","VRGNG":"Business Transaction"}
        missing=set(needed)-set(grid.ColumnOrder)
        if missing:
            self.press("wnd[0]/tbar[1]/btn[32]","Change Layout")
            self.check(windows=2)
            available=self.f(LAY+"cntlCONTAINER1_LAYO/shellcont/shell")
            labels={needed[k] for k in missing}
            matched={label:[] for label in labels}
            for i in range(available.RowCount):
                label=available.GetCellValue(i,"SELTEXT")
                if label in matched:
                    matched[label].append(i)
            require(all(len(matches)==1 for matches in matched.values()))
            idx=sorted(matches[0] for matches in matched.values())
            available.SelectedRows=",".join(map(str,idx))
            self.press(LAY+"btnAPP_WL_SING","Show selected fields")
            self.press("wnd[1]/tbar[0]/btn[0]","Transfer")
            grid=self.ready_grid()
        columns=set(grid.ColumnOrder)
        required={"AUFNR","BUKRS","GJAHR","PERIO","BUDAT","BELNR","VRGNG"}
        require(required<=columns)
        return grid, "KOKRS" in columns
    def kob1_batch(self,orders,*,controlling_area,start,end):
        require(controlling_area=="SGG")
        self.sap.home()
        self.s.StartTransaction("KOB1")
        continue_kob1_entry(self.sap,controlling_area,self.deadline)
        self.check()
        self.f("wnd[0]/usr/ctxtR_BUDAT-LOW").Text=start.strftime("%d.%m.%Y")
        self.f("wnd[0]/usr/ctxtR_BUDAT-HIGH").Text=end.strftime("%d.%m.%Y")
        p=self.f("wnd[0]/usr/btn%_AUFNR_%_APP_%-VALU_PUSH")
        require(p.Type=="GuiButton")
        p.Press()
        self.check(windows=2)
        with sap_clipboard(orders):
            self.press("wnd[1]/tbar[0]/btn[24]","Upload from clipboard")
        self.check(windows=2)
        self.press("wnd[1]/tbar[0]/btn[8]","Copy")
        self.check()
        self.press("wnd[0]/tbar[1]/btn[8]","Execute")
        grid=self.ready_grid()
        self.can_unwind=True
        grid, area_visible=self.ensure_kob1_document_layout(grid)
        requested={scope_key(k) for k in orders}
        for i in range(grid.RowCount):
            if grid.GetCellValue(i,"VRGNG")!="KOAO":continue
            order=str(grid.GetCellValue(i,"AUFNR")).strip()
            if scope_key(order) not in requested:continue
            if (str(grid.GetCellValue(i,"BUKRS")).strip()!="2000" or int(grid.GetCellValue(i,"GJAHR"))!=start.year or int(grid.GetCellValue(i,"PERIO"))!=start.month):continue
            if area_visible:
                require(str(grid.GetCellValue(i,"KOKRS")).strip().upper()==controlling_area)
            co=digits(grid.GetCellValue(i,"BELNR")).zfill(10)
            self.grid_rows.setdefault(co,{})[scope_key(order)]=i
            yield dict(order=order,coDocument=co,businessTransaction="KOAO",postingDate=parse_date(grid.GetCellValue(i,"BUDAT")))
    def accounting_documents(self,*,co_document,orders,company,year,period):
        self.check()
        grid=self.f(MAIN)
        index=self.grid_rows[co_document][scope_key(orders[0])]
        require(grid.GetCellValue(index,"VRGNG")=="KOAO" and digits(grid.GetCellValue(index,"BELNR")).zfill(10)==co_document)
        grid.SetCurrentCell(index,"BELNR")
        grid.SelectedRows=str(index)
        grid.DoubleClickCurrentCell()
        self.check()
        menu=self.f("wnd[0]/mbar/menu[4]/menu[0]")
        require(str(menu.Text).strip().casefold()=="accounting documents")
        menu.Select()
        self.check(windows=2)
        popup=self.f(POP)
        require({"OTEXT","DOCNR"}<=set(popup.ColumnOrder))
        entries=[]
        fi=[]
        for row in range(popup.RowCount):
            kind=str(popup.GetCellValue(row,"OTEXT")).strip().casefold()
            if kind not in {"accounting document","controlling document"}:continue
            number=digits(popup.GetCellValue(row,"DOCNR"))
            require(len(number)==10)
            if kind=="controlling document": entries.append(dict(kind="CO",number=number))
            else: fi.append((row,number))
        require(any(c["number"]==co_document for c in entries))
        for idx,number in fi:
            self.check(windows=2)
            popup=self.f(POP)
            require(popup.GetCellValue(idx,"DOCNR")==number)
            popup.SetCurrentCell(idx,"DOCNR")
            popup.DoubleClickCurrentCell()
            self.check("FB03")
            require(self.f("wnd[0]/usr/txtBKPF-BELNR").Text==number and
                    self.f("wnd[0]/usr/ctxtBKPF-BUKRS").Text==company and
                    int(self.f("wnd[0]/usr/txtBKPF-GJAHR").Text)==year and
                    int(self.f("wnd[0]/usr/txtBKPF-MONAT").Text)==period)
            entries.append(dict(kind="FI",number=number,company=company,fiscalYear=year))
            self.press("wnd[0]/tbar[0]/btn[3]","Back")
        self.check(windows=2)
        self.f("wnd[1]").Close()
        self.check()
        self.press("wnd[0]/tbar[0]/btn[3]","Back")
        self.check()
        require(self.f(MAIN).SubType=="GridView")
        return dict(coDocument=co_document,company=company,year=year,period=period,confirmedOrders=orders,
                    complete=True,documents=entries)
    def restore(self):
        # Recover only known read-only screens. Never dismiss unrelated dialogs.
        if self.s.Busy: return
        tx=str(self.s.Info.Transaction).upper()
        if tx=="FB03" and self.s.Children.Count==1:
            self.press("wnd[0]/tbar[0]/btn[3]","Back")
            tx=str(self.s.Info.Transaction).upper()
        if tx=="KOB1" and self.s.Children.Count==2:
            popup=self.s.FindById(POP,False)
            if popup is not None and {"OTEXT","DOCNR"}<=set(popup.ColumnOrder):self.f("wnd[1]").Close()
        if tx=="KOB1" and self.s.Children.Count==1 and not self.s.Busy:
            self.s.EndTransaction()
        self.sap.home()
