import unittest
from types import SimpleNamespace
from settlement_fi_area import continue_kob1_entry


class Children:
    def __init__(self, *items): self.items=items; self.Count=len(items)
    def __call__(self, idx): return self.items[idx]


class TestControllingArea(unittest.TestCase):
    def test_no_dialog_leaves_saved_default_alone(self):
        paths=[]
        sap=SimpleNamespace(s=SimpleNamespace(Busy=False,Children=Children(None)),f=lambda p:paths.append(p))
        self.assertFalse(continue_kob1_entry(sap,"SGG",10,clock=lambda:0))
        self.assertEqual(paths,["wnd[0]/usr/ctxtR_BUDAT-LOW"])

    def test_exact_dialog_sets_sgg_and_only_presses_save(self):
        calls=[]
        field=SimpleNamespace(Type="GuiCTextField",Name="P_KOKRS",Text="",Changeable=True)
        save=SimpleNamespace(Type="GuiButton",Tooltip="Save as User Parameters",Press=lambda:calls.append(field.Text))
        other=SimpleNamespace(Type="GuiButton",Tooltip="Continue",Press=lambda:self.fail("used Continue"))
        dlg=SimpleNamespace(Type="GuiModalWindow",Text="Set Controlling Area",Children=Children(field,save,other))
        sap=SimpleNamespace(s=SimpleNamespace(Busy=False,Children=Children(None,dlg)),f=lambda p:dlg,
                            check=lambda windows:SimpleNamespace(Transaction="KOB1"))
        self.assertTrue(continue_kob1_entry(sap,"SGG",10,clock=lambda:0))
        self.assertEqual(calls,["SGG"])
        sap.check=lambda windows:SimpleNamespace(Transaction="KOB8")
        with self.assertRaisesRegex(RuntimeError,"FI_READ_AREA_WRONG_TRANSACTION"):
            continue_kob1_entry(sap,"SGG",10,clock=lambda:0)
        self.assertEqual(calls,["SGG"])

    def test_not_matching_modal_leaves_it_untouched(self):
        dlg=SimpleNamespace(Type="GuiModalWindow",Text="Another dialog")
        sap=SimpleNamespace(s=SimpleNamespace(Busy=False,Children=Children(None,dlg)),f=lambda p:dlg)
        with self.assertRaisesRegex(RuntimeError,"FI_READ_UNEXPECTED_SAP_DIALOG"):
            continue_kob1_entry(sap,"SGG",10,clock=lambda:0)
