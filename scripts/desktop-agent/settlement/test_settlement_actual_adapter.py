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

    def test_basic_list_count_uses_category_not_candidate_count(self):
        def cell(x,y,value):
            return {"properties":{"Id":f"/app/con[0]/ses[0]/wnd[0]/usr/lbl[{x},{y}]","Text":value}}
        tree={"children":[cell(1,1,"Processing category"),cell(77,1,"Number"),
            cell(1,2,"Settlement executed"),cell(78,2,"3"),cell(1,3,"No change"),cell(78,3,"4")]}
        self.assertEqual(actual.basic_count(None,tree,7),3)
        self.assertIsNone(actual.basic_count(None,tree,2))
        self.assertIsNone(actual.basic_count(None,{"Text":"Settlement executed 4"},7))
        tree["children"] += [cell(1,4,"Settlement executed"),cell(78,4,"5")]
        self.assertIsNone(actual.basic_count(None,tree,7))

    def test_result_grid_count_requires_exact_labels(self):
        class Grid:
            RowCount=2
            VisibleRowCount=5
            ColumnOrder=["COLA","COLB"]
            def GetColumnTitles(self,col): return {"COLA":["Processing category"],"COLB":["Number"]}[col]
            def GetCellValue(self,row,col): return [("Settlement executed","1.234"),("No change","5")][row][col=="COLB"]
        sap=SimpleNamespace(f=lambda _:Grid())
        tree={"properties":{"Id":"/app/con[0]/ses[0]/wnd[0]/usr/grid/shell","Type":"GuiShell","SubType":"GridView"}}
        self.assertEqual(actual.basic_count(sap,tree,1300),1234)
        self.assertIsNone(actual.basic_count(sap,tree,1200))

if __name__=="__main__": unittest.main()
