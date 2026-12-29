import json
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import settlement_actual_adapter as actual

class ActualSafety(unittest.TestCase):
    def test_does_not_execute_when_mode_cannot_be_verified(self):
        class Sap:
            pressed = 0
            def main(self,test_mode=True):
                if not test_mode: raise actual.Hold("MODE_NOT_VERIFIED")
            def f(self,name):
                if name.endswith("btn[8]"):
                    return SimpleNamespace(Tooltip="Execute",Press=lambda:setattr(self,"pressed",1))
                return SimpleNamespace(Selected=True)
        with tempfile.TemporaryDirectory() as d:
            work=Path(d)
            s=Sap()
            with self.assertRaises(actual.Hold):
                actual.execute_once(s,work,"job","manifest",7)
            self.assertEqual(s.pressed,0)
            self.assertTrue((work/"actual-attempt.private.json").is_file())

    def test_wrong_grant_cannot_open_posting(self):
        with tempfile.TemporaryDirectory() as d:
            work=Path(d)
            (work/"posting-permit.json").write_text(json.dumps({"id":"other","manifest":"hash","authorized":True}),encoding="utf-8")
            with self.assertRaises(actual.Hold):
                actual.read_permit(work,"job","hash")

    def test_execute_called_once_in_simulated_actual_mode(self):
        class Sap:
            pressed=0
            field=SimpleNamespace(Selected=True)
            def main(self,test_mode=True):self_test.assertEqual(self.field.Selected,test_mode)
            def check(self): return SimpleNamespace(Program="SAPLOBJ1_PROCESSING_LOG")
            def f(self,name):
                if name.endswith("btn[8]"):
                    return SimpleNamespace(Tooltip="Execute",Press=lambda:setattr(self,"pressed",self.pressed+1))
                if name.endswith("TESTLAUF"):return self.field
                return SimpleNamespace(Id="wnd[0]",Text="Basic list")
            s=SimpleNamespace(GetObjectTree=lambda *_:json.dumps({"Text":"Processing completed with no errors"}))
        self_test=self
        with tempfile.TemporaryDirectory() as d:
            work=Path(d)
            s=Sap()
            out={}
            s.s.Busy=False
            self.assertEqual(actual.execute_once(s,work,"job","manifest",7,out,eligible_orders=[str(n) for n in range(1,8)]),"ACTUAL_COMPLETED")
            self.assertEqual(s.pressed,1)
            self.assertEqual(out["processedOrders"],7)

    def test_separate_explicit_pc_scope_and_shared_variant(self):
        self.assertEqual(actual.allowed_companies({}),{"2000"})
        self.assertEqual(actual.allowed_companies({"actualCompanies":["2000","7000"]}),{"2000","7000"})
        for config in ({"actualCompanies":[]},{"actualCompanies":"7000"},{"actualCompanies":["9999"]}):
            with self.assertRaises(actual.Hold): actual.allowed_companies(config)
        def row(label,value): return ["1000",label,"S","I","EQ",value,""]
        before=[row("Order","100"),row("Company code","2000"),row("Controlling area","SGG"),
                row("Plant","7301")]
        good=[row("Order","200"),row("Company code","7000"),row("Controlling area","SGG"),row("Plant","7301")]
        actual.verify_saved(before,good,["200"],"7000",allow_company_change=True)
        with self.assertRaises(actual.Hold): actual.verify_saved(before,good,["200"],"7000")
        bad=good[:-1]+[row("Plant","7302")]
        with self.assertRaises(actual.Hold): actual.verify_saved(before,bad,["200"],"7000",allow_company_change=True)
        with self.assertRaises(actual.Hold): actual.verify_saved(before,good+[row("Company code","2000")],["200"],"7000",allow_company_change=True)

    def test_success_is_eligible_orders_without_error(self):
        eligible=[str(n) for n in range(1,101)]
        self.assertEqual(actual.nonerror_count("ACTUAL_COMPLETED",eligible,[],errors_complete=False),100)
        self.assertEqual(actual.nonerror_count("ACTUAL_EXCEPTION",eligible,
            [{"order":"007"},{"order":"000000000007"}],errors_complete=True),99)

    def test_ambiguous_error_results_and_scope_do_not_infer_success(self):
        eligible=["1","2","3"]
        for outcome,errors,complete in (
            ("ACTUAL_EXCEPTION",[],False),
            ("ACTUAL_EXCEPTION",[{"order":"2"}],False),
            ("ACTUAL_EXCEPTION",[],True),
            ("ACTUAL_EXCEPTION",[{"order":"4"}],True),
            ("ACTUAL_COMPLETED",[{"order":"2"}],True),
            ("ACTUAL_UNVERIFIED",[],False)):
            self.assertIsNone(actual.nonerror_count(outcome,eligible,errors,errors_complete=complete))
        self.assertIsNone(actual.nonerror_count("ACTUAL_COMPLETED",["1","01"],[],errors_complete=False))

if __name__=="__main__": unittest.main()
