import sys
import unittest
from types import SimpleNamespace as NS
from unittest.mock import patch

from settlement_test_adapter import Hold, opened_clipboard, sap_clipboard


class error(Exception):
    pass


class Clipboard:
    def __init__(self, errors=None, fail_set=False):
        self.text, self.seq = "original", 1
        self.opens, self.closes = 0, 0
        self.errors = errors or {}
        self.fail_set = fail_set
        self.writes = []

    def OpenClipboard(self):
        self.opens += 1
        if self.opens in self.errors:
            raise error(self.errors[self.opens], "OpenClipboard", "private")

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
        if self.fail_set:
            self.fail_set = False
            raise error(5, "SetClipboardText", "private")
        self.text = value
        self.seq += 1
        self.writes.append(value)


class ClipboardTests(unittest.TestCase):
    def simulate(self, cb, body):
        ctypes = NS(windll=NS(user32=NS(GetClipboardSequenceNumber=lambda: cb.seq)), c_uint=int)
        with patch.dict(sys.modules, {"win32clipboard": cb, "win32con": NS(CF_UNICODETEXT=13), "ctypes": ctypes}):
            with patch("settlement_test_adapter.time.sleep") as waits:
                with sap_clipboard([str(x).zfill(12) for x in range(1, 97)]):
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
        cb = Clipboard(dict.fromkeys(range(1, 7), 5))
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_SNAPSHOT_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"))
        self.assertEqual((cb.opens, cb.closes, cb.writes, cb.text), (6, 0, [], "original"))

    def test_unexpected_error_not_retried(self):
        cb = Clipboard({1: 87})
        with patch("settlement_test_adapter.time.sleep") as waits:
            with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_WRITE_FAILED$"):
                with opened_clipboard(cb, "WRITE"):
                    self.fail("opened")
            waits.assert_not_called()
        self.assertEqual(cb.opens, 1)

    def test_clipboard_write_failure_restores_prior(self):
        cb = Clipboard(fail_set=True)
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_WRITE_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"))
        self.assertEqual(cb.text, "original")

    def test_verify_open_failure_still_restores_prior(self):
        cb = Clipboard(dict.fromkeys(range(3, 9), 5))
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_VERIFY_FAILED$"):
            self.simulate(cb, lambda: self.fail("paste executed"))
        self.assertEqual(cb.text, "original")

    def test_external_copy_is_not_overwritten(self):
        cb = Clipboard()
        self.simulate(cb, lambda: cb.SetClipboardText("new copy", 13))
        self.assertEqual(cb.text, "new copy")

    def test_restore_open_failure_never_retries_the_paste(self):
        cb = Clipboard(dict.fromkeys(range(4, 10), 5))
        calls = []
        with self.assertRaisesRegex(Hold, "^WINDOWS_CLIPBOARD_OPEN_RESTORE_FAILED$"):
            self.simulate(cb, lambda: calls.append("paste"))
        self.assertEqual(calls, ["paste"])
