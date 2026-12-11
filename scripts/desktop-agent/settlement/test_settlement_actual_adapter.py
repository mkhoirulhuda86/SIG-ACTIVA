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
            self.assertEqual(actual.execute_once(s,work,"job","manifest",7),"ACTUAL_COMPLETED")
            self.assertEqual(s.pressed,1)

if __name__=="__main__": unittest.main()
