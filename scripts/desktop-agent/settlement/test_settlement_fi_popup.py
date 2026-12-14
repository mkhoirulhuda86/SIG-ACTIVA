import unittest
from settlement_fi_popup import parse_popup_rows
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
