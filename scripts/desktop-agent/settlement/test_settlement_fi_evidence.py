from datetime import date
import hashlib
import json
import unittest
from settlement_fi_evidence import collect_fi_evidence, attach_without_affecting_outcome
from settlement_fi_after_complete import authorize_exact_current_co, bind_ack, build_report
from settlement_fi_job import evidence_for_job

SCOPE=dict(company="2000", year=2090, period=2)
CURRENT={
    "0000000001":{**SCOPE,"orders":frozenset({"123"})},
    "0000000002":{**SCOPE,"orders":frozenset({"456"})},
}
class Fake:
    count=0
    def kob1_batch(self, **scope):
        self.count+=1
        assert scope==dict(orders=("123","456","789"), controlling_area="SGG",
                           start=date(2090,2,1), end=date(2090,2,28))
        for order,co,bt in (("123","0000000001","KOAO"),("123","0000000001","KOAO"),
                            ("123","0000000099","KOAO"),("789","0000000001","KOAO"),
                            ("456","0000000002","KOAO"),("789","0000000002","COIN")):
            yield dict(order=order, coDocument=co,businessTransaction=bt, postingDate=date(2090,2,27))
    def accounting_documents(self, **scope):
        order,=scope["orders"]
        co=scope["co_document"]
        if co=="0000000099":
            raise AssertionError("historical CO must not be opened")
        items=[dict(kind="CO",number=co)]
        if order=="123":
            items += [dict(kind="FI",number="0000000003",fiscalYear=2090,company="2000")]*2
        return dict(coDocument=co, confirmedOrders=[order], complete=True,
                    company="2000", year=2090, period=2, documents=items)

class Test(unittest.TestCase):
    def test_batch(self):
        f=Fake()
        calls=[]
        read=f.accounting_documents
        f.accounting_documents=lambda **kw: (calls.append(kw["co_document"]),read(**kw))[1]
        r=collect_fi_evidence(f, ["123","456","789"], authorized_co=CURRENT, **SCOPE)
        self.assertEqual(f.count,1)
        self.assertEqual(calls,["0000000001","0000000002"])
        self.assertEqual([x["status"] for x in r["rows"]], ["FI_LINKED","CO_ONLY","UNVERIFIED"])
        self.assertEqual(r["rows"][0]["documents"], [dict(number="0000000003",fiscalYear=2090,company="2000")])
    def test_aliases(self):
        with self.assertRaises(ValueError):
            collect_fi_evidence(Fake(), ["123","0123"], authorized_co=CURRENT, **SCOPE)
    def test_without_run_proof_no_sap_lookup(self):
        f=Fake()
        r=collect_fi_evidence(f, ["123","456","789"], authorized_co={}, **SCOPE)
        self.assertEqual(f.count,0)
        self.assertEqual([x["status"] for x in r["rows"]], ["UNVERIFIED"]*3)
    def test_one_job_uses_admitted_koc4_orders_and_reports_only_proven_fi(self):
        orders=["123","456","789"]
        request={**SCOPE,"jobId":"e88b85b5-76d8-4ed8-8187-dfafaa54a2fd"}
        scope,receipt,ids=bind_ack({"status":"DONE","fiReceipt":"a"*64},request,"b"*64,
                                   orders,"ACTUAL_COMPLETED")
        proof={**scope,"source":"EXACT_KO8G_EXECUTION","rows":[
            {"order":"123","coDocument":"0000000001"},
            {"order":"456","coDocument":"0000000002"},
        ]}
        authorized=authorize_exact_current_co(scope,ids,[],[],proof)
        read=collect_fi_evidence(Fake(),orders,authorized_co=authorized,**SCOPE)
        payload=build_report(scope,receipt,ids,read,authorized)
        self.assertEqual(payload["jobId"],request["jobId"])
        self.assertEqual(payload["orderIds"],orders)
        self.assertEqual(payload["fiEvidence"]["rows"],[
            {"order":"123","status":"FI_LINKED","documents":[dict(number="0000000003",fiscalYear=2090,company="2000")]},
            {"order":"456","status":"CO_ONLY","documents":[]},
            {"order":"789","status":"UNVERIFIED","documents":[]},
        ])
        self.assertEqual(authorize_exact_current_co(scope,ids,[],[],{**proof,"manifest":"c"*64}),{})
    def test_production_reader_entry_consumes_only_the_original_manifest(self):
        orders=["123","456","789"]
        encoded=json.dumps({"scope":{**SCOPE,"mode":"ACTUAL_RUN"},"orders":[123,456,789]},
                           separators=(",",":"),sort_keys=True).encode()
        bundle={**SCOPE,"jobId":"e88b85b5-76d8-4ed8-8187-dfafaa54a2fd",
                "manifest":hashlib.sha256(encoded).hexdigest(),"orderIds":orders,
                "provenance":"UNVERIFIED","currentCo":[]}
        def cannot_open_sap(_):
            self.fail("no current-run proof; KOB1 must not launch")
        self.assertTrue(all(row["status"]=="UNVERIFIED" for row in evidence_for_job(bundle,cannot_open_sap)["rows"]))
        with self.assertRaisesRegex(ValueError,"FI_JOB_MANIFEST"):
            evidence_for_job({**bundle,"orderIds":["123","456","790"]},cannot_open_sap)
        bundle.update(provenance="EXACT_KO8G_EXECUTION",currentCo=[
            {"order":"123","coDocument":"0000000001"},{"order":"456","coDocument":"0000000002"}])
        class MockTransport(Fake):
            def restore(self):
                pass
        self.assertEqual([r["status"] for r in evidence_for_job(bundle,lambda _:MockTransport())["rows"]],
                         ["FI_LINKED","CO_ONLY","UNVERIFIED"])
    def test_failed_lookup_does_not_change_posting(self):
        class Failed:
            def kob1_batch(self,**scope): raise RuntimeError()
        r=dict(status="ACTUAL_COMPLETED",orders=3)
        attach_without_affecting_outcome(r, Failed(), ["123","456","789"], authorized_co=CURRENT, **SCOPE)
        self.assertEqual(r, dict(status="ACTUAL_COMPLETED",orders=3))
if __name__=="__main__":
    unittest.main()
