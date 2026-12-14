from types import SimpleNamespace
import unittest
from settlement_fi_sap_ready import wait_until_ready


class TestSapReady(unittest.TestCase):
    def setUp(self):
        self.now = 0
        self.info_checks = 0
        self.sleeps = []
        self.session = SimpleNamespace(Busy=False, Children=SimpleNamespace(Count=1))
        self.sap = SimpleNamespace(s=self.session, check=self.check)

    def check(self, windows):
        self.info_checks += 1
        assert not self.session.Busy
        assert self.session.Children.Count == windows
        return SimpleNamespace(Transaction="KOB1")

    def pause(self, amount):
        self.now += amount
        self.sleeps.append(amount)

    def wait(self, windows=1, deadline=5, pause=None):
        return wait_until_ready(self.sap, "KOB1", windows, deadline,
                                clock=lambda: self.now, pause=pause or self.pause)

    def test_ready_is_immediate(self):
        self.assertEqual(self.wait().Transaction, "KOB1")
        self.assertFalse(self.sleeps)

    def test_busy_and_late_popup_dont_call_info_early(self):
        self.session.Busy = True
        def transition(amount):
            self.pause(amount)
            self.assertEqual(self.info_checks, 0)
            if len(self.sleeps) == 1:
                self.session.Busy = False
            if len(self.sleeps) == 2:
                self.session.Children.Count = 2
        self.assertEqual(self.wait(2, pause=transition).Transaction, "KOB1")
        self.assertEqual(len(self.sleeps), 2)
        self.assertEqual(self.info_checks, 1)

    def test_busy_past_deadline_has_no_metadata_calls(self):
        self.session.Busy = True
        with self.assertRaisesRegex(RuntimeError, "FI_READ_SAP_NOT_READY"):
            self.wait(deadline=0.32)
        self.assertEqual(self.info_checks, 0)
        self.assertAlmostEqual(self.now, 0.32)

    def test_unexpected_dialog_isnt_dismissed_or_retried(self):
        self.session.Children.Count = 2
        with self.assertRaisesRegex(RuntimeError, "FI_READ_UNEXPECTED_SAP_DIALOG"):
            self.wait()
        self.assertEqual(self.info_checks, 0)
        self.assertFalse(self.sleeps)
