import unittest
from types import SimpleNamespace
from settlement_fi_popup import parse_popup_rows, require_current_kob1_row
from settlement_fi_scope_delta import exact_co_delta

SCOPE=dict(company="2000",year=2090,period=2,lease="synthetic",manifest="synthetic")
def snap(rows):return dict(scope=SCOPE,complete=True,byOrder=rows)
class Tests(unittest.TestCase):
    def test_popup_preserves_unknown_header(self):
        r=parse_popup_rows([("Accounting document","0000000022"),("Controlling Document","0000000001")],"0000000001")
        self.assertEqual(r[-1],dict(kind="FI",number="0000000022",company=None,fiscalYear=None,source="ACCOUNTING_DOCUMENTS"))
    def test_popup_rejects_second_co(self):
        with self.assertRaises(RuntimeError):
            parse_popup_rows([("Controlling Document","0000000001"),("Controlling Document","0000000002")],"0000000001")
    def test_popup_unknown_document_type_is_not_co_only(self):
        with self.assertRaises(RuntimeError):
            parse_popup_rows([("Controlling Document","0000000001"),("Unknown","0000000002")],"0000000001")

    def test_live_row_revalidated_with_optional_area(self):
        row={"AUFNR":"0123","BUKRS":"2000","GJAHR":"2026","PERIO":"012","BELNR":"0000000001","VRGNG":"KOAO","BUDAT":"14.12.2026"}
        grid=SimpleNamespace(ColumnOrder=row.keys(),RowCount=1,GetCellValue=lambda i,key:row[key])
        args=(grid,0,"123","0000000001","2000",2026,12)
        require_current_kob1_row(*args)  # Missing KOKRS does not add navigation.
        row["KOKRS"]="SGG"
        require_current_kob1_row(*args)
        row["KOKRS"]="BAD"
        with self.assertRaises(RuntimeError):
            require_current_kob1_row(*args)
        row.pop("KOKRS")
        for key,wrong in (("AUFNR","456"),("BUKRS","3000"),("GJAHR","2025"),("PERIO","11"),("BELNR","0000000002")):
            previous=row[key]
            row[key]=wrong
            with self.assertRaises(RuntimeError):
                require_current_kob1_row(*args)
            row[key]=previous

    def test_delta_ambiguous_orders_unresolved(self):
        old=snap({"123":["0000000001"],"456":[],"789":[]})
        new=snap({"123":["0000000001","0000000002"],"456":["0000000003","0000000004"],"789":[]})
        r=exact_co_delta(old,new,orders=["123","456","789"],**SCOPE)
        self.assertEqual(set(r),{"0000000002"})
        self.assertEqual(r["0000000002"]["orders"],frozenset({"123"}))
    def test_delta_refuses_incomplete(self):
        old=snap({"123":[]})
        with self.assertRaises(ValueError):
            exact_co_delta(old,{**old,"complete":False},orders=["123"],**SCOPE)
if __name__=="__main__":unittest.main()
