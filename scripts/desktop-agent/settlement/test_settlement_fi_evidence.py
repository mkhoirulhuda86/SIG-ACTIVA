from datetime import date
import unittest
from settlement_fi_evidence import collect_fi_evidence, attach_without_affecting_outcome

SCOPE=dict(company="2000", year=2090, period=2)
class Fake:
    count=0
    def kob1_batch(self, **scope):
        self.count+=1
        assert scope==dict(orders=("123","456","789"), controlling_area="SGG",
                           start=date(2090,2,1), end=date(2090,2,28))
        for order,co,bt in (("123","0000000001","KOAO"),("123","0000000001","KOAO"),
                            ("456","0000000002","KOAO"),("789","0000000002","COIN")):
            yield dict(order=order, coDocument=co,businessTransaction=bt, postingDate=date(2090,2,27))
    def accounting_documents(self, **scope):
        order,=scope["orders"]
        co=scope["co_document"]
        items=[dict(kind="CO",number=co)]
        if order=="123":
            items += [dict(kind="FI",number="0000000003",fiscalYear=2090,company="2000")]*2
        return dict(coDocument=co, confirmedOrders=[order], complete=True,
                    company="2000", year=2090, period=2, documents=items)

class Test(unittest.TestCase):
    def test_batch(self):
        f=Fake()
        r=collect_fi_evidence(f, ["123","456","789"], **SCOPE)
        self.assertEqual(f.count,1)
        self.assertEqual([x["status"] for x in r["rows"]], ["FI_LINKED","CO_ONLY","UNVERIFIED"])
        self.assertEqual(r["rows"][0]["documents"], [dict(number="0000000003",fiscalYear=2090,company="2000")])
    def test_aliases(self):
        with self.assertRaises(ValueError):
            collect_fi_evidence(Fake(), ["123","0123"], **SCOPE)
    def test_failed_lookup_does_not_change_posting(self):
        class Failed:
            def kob1_batch(self,**scope): raise RuntimeError()
        r=dict(status="ACTUAL_COMPLETED",orders=3)
        attach_without_affecting_outcome(r, Failed(), ["123","456","789"], **SCOPE)
        self.assertEqual(r, dict(status="ACTUAL_COMPLETED",orders=3))
if __name__=="__main__":
    unittest.main()
