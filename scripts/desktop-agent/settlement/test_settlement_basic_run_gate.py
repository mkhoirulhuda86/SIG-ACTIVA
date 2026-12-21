import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from settlement_actual_adapter import Hold, test_gate as run_test_gate


class SettlementPostingGate(unittest.TestCase):
    def fake(self, outcome):
        sap=Mock()
        execute=Mock(Tooltip="Execute")
        back=Mock(Tooltip="Back (F3)")
        objects={
            "wnd[0]/usr/chkLKO74-LIST":Mock(Selected=True),
            "wnd[0]/tbar[1]/btn[8]":execute,
            "wnd[0]/tbar[0]/btn[3]":back,
            "wnd[0]":Mock(Id="/app/con[0]/ses[0]/wnd[0]",Text="Orders Basic list"),
        }
        sap.f.side_effect=objects.__getitem__
        sap.check.return_value=Mock(Program="SAPLOBJ1_PROCESSING_LOG")
        sap.s.GetObjectTree.return_value=json.dumps({"Text":outcome})
        return sap,execute,back

    def test_explicit_clean_result_returns_to_test_mode(self):
        sap,execute,back=self.fake("Processing completed with no errors")
        with TemporaryDirectory() as d:
            work=Path(d)
            run_test_gate(sap,work,["123"],"demo")
            self.assertFalse((work/"posting-ready.json").exists())
            self.assertFalse((work/"posting-permit.json").exists())
            self.assertTrue((work/"ko8g-test-evidence.private.json").is_file())
        execute.Press.assert_called_once()
        back.Press.assert_called_once()
        self.assertEqual(sap.main.call_count,2)
        self.assertTrue(all(x.kwargs=={"test_mode":True} for x in sap.main.call_args_list))

    def test_error_keeps_local_evidence_and_never_returns_for_post(self):
        sap,execute,back=self.fake("Processing completed with errors")
        with TemporaryDirectory() as d:
            work=Path(d)
            with self.assertRaisesRegex(Hold,"KO8G_TEST_EXCEPTION_BEFORE_POSTING"):
                run_test_gate(sap,work,["123"],"demo")
            evidence=json.loads((work/"ko8g-test-messages.private.json").read_text(encoding="utf-8"))
            self.assertFalse(evidence["detailsComplete"])
            self.assertEqual(evidence["messageDetail"],"ORDER_MESSAGE_NOT_AVAILABLE")
            self.assertFalse((work/"posting-ready.json").exists())
        execute.Press.assert_called_once()
        back.Press.assert_not_called()

    def test_unknown_is_not_success(self):
        sap,execute,back=self.fake("SAP returned a list")
        with TemporaryDirectory() as d:
            work=Path(d)
            with self.assertRaisesRegex(Hold,"KO8G_TEST_OUTCOME_UNVERIFIED"):
                run_test_gate(sap,work,["123"],"demo")
            self.assertFalse((work/"posting-ready.json").exists())
        execute.Press.assert_called_once()
        back.Press.assert_not_called()

    def test_refuses_old_permit(self):
        sap,execute,back=self.fake("Processing completed with no errors")
        with TemporaryDirectory() as d:
            work=Path(d)
            (work/"posting-permit.json").write_text("{}")
            with self.assertRaisesRegex(Hold,"KO8G_TEST_STARTED_AFTER_POSTING_GRANT"):
                run_test_gate(sap,work,["123"],"demo")
        execute.Press.assert_not_called()
        back.Press.assert_not_called()


if __name__=="__main__":
    unittest.main()
