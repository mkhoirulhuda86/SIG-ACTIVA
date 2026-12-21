import sys
import io
import unittest
from contextlib import contextmanager, nullcontext, redirect_stderr
from types import SimpleNamespace as NS
from unittest.mock import Mock, patch

from settlement_test_adapter import Hold, Sap, opened_clipboard, sap_clipboard


class Clipboard:
    def __init__(self, errors=None, fail_set=False, *, occupied=True, set_errors=None):
        self.text, self.seq = "original", 1
        self.opens, self.closes = 0, 0
        self.errors = errors or {}
        self.fail_set = fail_set
        self.set_errors = set_errors or {}
        self.set_calls = 0
        self.writes = []
        self.occupied = occupied
        self.code = 0

    def OpenClipboard(self, hwnd):
        if hwnd != 123:
            raise AssertionError("A non-null owned window is required")
        self.opens += 1
        self.code = self.errors.get(self.opens, 0)
        return self.opens not in self.errors

    def GetOpenClipboardWindow(self):
        return 456 if self.occupied else 0

    def owner(self):
        return self, 123, lambda code: None, lambda: self.code

    def CloseClipboard(self):
        self.closes += 1

    def EnumClipboardFormats(self, f):
        return 13 if f == 0 and self.text is not None else 0

    def IsClipboardFormatAvailable(self, f):
        return f == 13 and self.text is not None

    def GetClipboardData(self, f):
        return self.text

    def EmptyClipboard(self):
        self.seq += 1
        self.text = None

    def SetClipboardText(self, value, _format):
        self.set_calls += 1
        if self.set_calls in self.set_errors:
            raise OSError(self.set_errors[self.set_calls], "private payload")
        if self.fail_set:
            self.fail_set = False
            raise OSError(5, "private")
        self.text = value
        self.seq += 1
        self.writes.append(value)


class ClipboardTests(unittest.TestCase):
    def simulate(self, cb, body, *, on_wait=None, count=96):
        ctypes = NS(windll=NS(user32=NS(GetClipboardSequenceNumber=lambda: cb.seq)), c_uint=int)
        with patch.dict(sys.modules, {"win32clipboard": cb, "win32con": NS(CF_UNICODETEXT=13), "ctypes": ctypes}):
            with (patch("settlement_test_adapter.time.sleep", side_effect=on_wait) as waits,
                  patch("settlement_test_adapter.clipboard_window", return_value=nullcontext(cb.owner()))):
                with sap_clipboard([str(x).zfill(12) for x in range(1, count + 1)]):
                    body()
                return waits.call_count

    def test_all_four_contention_phases_and_96_lines_with_one_paste(self):
        cb = Clipboard({1: 5, 3: 170, 5: 0, 7: 5})
        paste = []

        def observe():
            paste.append(cb.text.split("\r\n"))

        self.assertEqual(self.simulate(cb, observe), 4)
        self.assertEqual(paste, [[str(x).zfill(12) for x in range(1, 97)]])
        self.assertEqual((cb.opens, cb.closes, len(cb.writes), cb.text), (8, 4, 2, "original"))

    def test_snapshot_failure_is_bounded_and_has_no_writes(self):
        cb = Clipboard(dict.fromkeys(range(1, 32), 5))
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_SNAPSHOT_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"))
        self.assertEqual((cb.opens, cb.closes, cb.writes, cb.text), (31, 0, [], "original"))

    def test_unexpected_error_not_retried(self):
        cb = Clipboard({1: 6})
        with patch("settlement_test_adapter.time.sleep") as waits:
            with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_WRITE_FAILED$"):
                with opened_clipboard(cb, "WRITE", cb.owner()):
                    self.fail("opened")
            waits.assert_not_called()
        self.assertEqual(cb.opens, 1)

    def test_clipboard_write_failure_restores_prior_then_retries_once(self):
        for count in (1, 33, 55, 96, 2500):
            with self.subTest(count=count):
                cb = Clipboard(fail_set=True)
                payload = []
                with redirect_stderr(io.StringIO()) as log:
                    self.assertEqual(self.simulate(cb, lambda: payload.append(cb.text), count=count), 1)
                self.assertEqual(len(payload), 1)
                self.assertEqual(payload[0].split("\r\n"), [str(x).zfill(12) for x in range(1, count+1)])
                self.assertEqual(cb.text, "original")
                self.assertEqual(cb.set_calls, 4)  # failed set, rollback, successful set, restore
                self.assertIn("phase=SET_TEXT win32=5", log.getvalue())
                self.assertNotIn("private", log.getvalue())
                self.assertNotIn("000000000001", log.getvalue())

    def test_persistent_write_failure_stops_after_two_attempts(self):
        cb = Clipboard(set_errors={1: 5, 3: 170})
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_WRITE_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"))
        self.assertEqual((cb.text, cb.set_calls), ("original", 4))

    def test_unknown_nontransient_failure_is_not_retried(self):
        cb = Clipboard(set_errors={1: 87})
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_WRITE_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"), on_wait=lambda _: self.fail("retried"))
        self.assertEqual((cb.text, cb.set_calls), ("original", 2))

    def test_failed_rollback_blocks_retry_and_paste(self):
        cb = Clipboard(set_errors={1: 5, 2: 5})
        with redirect_stderr(io.StringIO()) as log:
            with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_RESTORE_FAILED$"):
                self.simulate(cb, lambda: self.fail("paste executed"), on_wait=lambda _: self.fail("retried"))
        self.assertEqual(cb.set_calls, 2)
        self.assertIn("phase=ROLLBACK win32=5", log.getvalue())
        self.assertNotIn("private payload", log.getvalue())

    def test_concurrent_copy_between_write_attempts_blocks_second_write(self):
        for copied in ("new user content",):
            cb = Clipboard(fail_set=True)
            def new_copy(_):
                cb.SetClipboardText(copied, 13)
            with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_CHANGED$"):
                self.simulate(cb, lambda: self.fail("paste executed"), on_wait=new_copy)
            self.assertEqual((cb.text, cb.set_calls), (copied, 3))

    def test_empty_failure_does_not_attempt_set_or_retry(self):
        cb = Clipboard()
        cb.EmptyClipboard = Mock(side_effect=OSError(5, "private payload"))
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_WRITE_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"), on_wait=lambda _: self.fail("retried"))
        cb.EmptyClipboard.assert_called_once()
        self.assertEqual(cb.text, "original")
        self.assertEqual(cb.set_calls, 0)

    def test_verify_open_failure_still_restores_prior(self):
        cb = Clipboard(dict.fromkeys(range(3, 34), 5))
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_VERIFY_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"))
        self.assertEqual(cb.text, "original")

    def test_external_copy_is_not_overwritten(self):
        cb = Clipboard()
        self.simulate(cb, lambda: cb.SetClipboardText("new copy", 13))
        self.assertEqual(cb.text, "new copy")

    def test_restore_open_failure_never_retries_the_paste(self):
        cb = Clipboard(dict.fromkeys(range(4, 35), 5))
        calls = []
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_RESTORE_FAILED$"):
            self.simulate(cb, lambda: calls.append("paste"))
        self.assertEqual(calls, ["paste"])


    def test_ambiguous_access_denied_without_open_owner_is_bounded(self):
        cb = Clipboard(dict.fromkeys(range(1, 32), 5), occupied=False)
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_SNAPSHOT_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"))
        self.assertEqual((cb.opens, cb.writes, cb.text), (31, [], "original"))

    def test_unknown_owner_contention_can_retry_and_recover(self):
        cb = Clipboard({n: (5 if n % 2 else 170) for n in range(1, 17)}, occupied=False)
        calls = []
        self.assertEqual(self.simulate(cb, lambda: calls.append(cb.text)), 16)
        self.assertEqual(len(calls), 1)
        self.assertEqual(cb.text, "original")

    def test_external_copy_of_same_text_is_not_overwritten(self):
        cb = Clipboard()
        def user_copy():
            cb.SetClipboardText(cb.text, 13)
        self.simulate(cb, user_copy)
        self.assertEqual(len(cb.writes), 2)
        self.assertNotEqual(cb.text, "original")

    def test_busy_then_ready_reacquires_dialog_and_pastes_once(self):
        sap, upload = self.mock_sap([True, True, False])
        with (patch("settlement_test_adapter.sap_clipboard", self.clipboard_with_readiness),
              patch("settlement_test_adapter.time.sleep") as waits):
            sap.paste_orders_from_clipboard(["000000000001"], "table")
        self.assertEqual(waits.call_count, 2)
        self.assertEqual(sap.check.call_count, 2)
        upload.Press.assert_called_once()

    def test_busy_timeout_does_not_paste(self):
        sap, upload = self.mock_sap([True] * 31)
        with (patch("settlement_test_adapter.sap_clipboard", self.clipboard_with_readiness),
              patch("settlement_test_adapter.time.sleep") as waits):
            with self.assertRaisesRegex(Hold, "^SAP_ORDER_DIALOG_READY_TIMEOUT$"):
                sap.paste_orders_from_clipboard(["000000000001"], "table")
        self.assertEqual(waits.call_count, 30)
        sap.check.assert_not_called()
        upload.Press.assert_not_called()

    def test_wrong_modal_or_upload_control_does_not_paste(self):
        for title, tooltip, error_code in (
            ("Other Window", "Upload from clipboard", "PM_SI_ORDER_DIALOG_UNVERIFIED"),
            ("Multiple Selection for Order", "Not Upload from clipboard", "PM_SI_BULK_BUTTON_UNVERIFIED"),
        ):
            sap, upload = self.mock_sap([False], title=title, tooltip=tooltip)
            with patch("settlement_test_adapter.sap_clipboard", self.clipboard_with_readiness):
                with self.assertRaisesRegex(Hold, "^" + error_code + "$"):
                    sap.paste_orders_from_clipboard(["000000000001"], "table")
            upload.Press.assert_not_called()

    def test_failed_sap_press_is_not_retried(self):
        sap, upload = self.mock_sap([False])
        upload.Press.side_effect = RuntimeError("private")
        with patch("settlement_test_adapter.sap_clipboard", self.clipboard_with_readiness):
            with self.assertRaisesRegex(Hold, "^PM_SI_CLIPBOARD_UPLOAD_FAILED$"):
                sap.paste_orders_from_clipboard(["000000000001"], "table")
        upload.Press.assert_called_once()

    @staticmethod
    @contextmanager
    def clipboard_with_readiness(orders, *, before_verify=None, write_budget=None):
        before_verify()
        yield lambda: None

    @staticmethod
    def mock_sap(busy, *, title="Multiple Selection for Order", tooltip="Upload from clipboard (Shift+F12)"):
        states = iter(busy)

        class Session:
            @property
            def Busy(self):
                return next(states)

        upload = NS(Tooltip=tooltip, Press=Mock())
        controls = {"wnd[1]": NS(Text=title), "table": NS(Type="GuiTableControl"),
                    "wnd[1]/tbar[0]/btn[24]": upload}
        sap = Sap.__new__(Sap)
        sap.s = Session()
        sap.check = Mock()
        sap.f = controls.__getitem__
        return sap, upload

    def test_changed_sap_modal_while_verifying_clipboard_never_pastes(self):
        sap, upload = self.mock_sap([False])
        old_find = sap.f
        new_modal = False

        def find(control):
            return NS(Text="Other Window") if new_modal and control == "wnd[1]" else old_find(control)

        @contextmanager
        def changed_during_verify(orders, *, before_verify=None, write_budget=None):
            nonlocal new_modal
            before_verify()
            new_modal = True
            yield lambda: None

        sap.f = find
        with patch("settlement_test_adapter.sap_clipboard", changed_during_verify):
            with self.assertRaisesRegex(Hold, "^PM_SI_ORDER_DIALOG_UNVERIFIED$"):
                sap.paste_orders_from_clipboard(["000000000001"], "table")
        upload.Press.assert_not_called()
