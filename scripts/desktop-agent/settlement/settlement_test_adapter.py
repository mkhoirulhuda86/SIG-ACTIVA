"""Local Settlement Test Run adapter. No Actual Run, cloud upload, or retries."""
from __future__ import annotations
import argparse
from collections import Counter
from contextlib import ExitStack, contextmanager, redirect_stderr
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from zipfile import ZipFile

KOC_SHA = "8c370d8680ccd27b021409f7a59f58b4452205448c3ea24eaf0207de57ab50d8"
COMPANIES = {"7000", "2000"}
VAR = "wnd[0]/usr/subBLOCK1:SAPLKASS:0100/"
COLS = ("SCREEN", "TEXT", "KIND", "SIGN", "OPTION", "LOW", "HIGH")


class JobTrace:
    """Local per-process timeline; diagnostic failures must not affect posting."""
    def __init__(self, path):
        self.path = path
        self.last_done = None
        self.failed_stage = None
        self.active_stage = None

    def emit(self, step, event, elapsed_ms=None, code=None):
        record = {"utc": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                  "step": step, "event": event}
        if elapsed_ms is not None:
            record["elapsedMs"] = elapsed_ms
        if code is not None:
            record["code"] = code
        try:
            with self.path.open("a", encoding="utf-8") as stream:
                stream.write(json.dumps(record, separators=(",", ":")) + "\n")
                stream.flush()
        except OSError:
            pass  # Posting evidence files retain their original fail-closed behavior.

    @contextmanager
    def step(self, stage):
        start = time.monotonic()
        prior = self.active_stage
        self.active_stage = stage
        self.emit(stage, "START")
        try:
            yield
        except Exception as exc:
            if self.failed_stage is None:
                self.failed_stage = stage
            reason = str(exc) if isinstance(exc, Hold) else ""
            code = reason if re.fullmatch(r"[A-Z][A-Z0-9_]{0,79}", reason) else "UNEXPECTED_ERROR"
            self.emit(stage, "FAIL", round((time.monotonic()-start)*1000), code)
            raise
        else:
            self.last_done = stage
            self.emit(stage, "OK", round((time.monotonic()-start)*1000))
        finally:
            self.active_stage = prior

    def last_stage(self):
        return self.failed_stage or self.active_stage or self.last_done


class Hold(Exception):
    """Deliberate stop; the human-readable code does not contain SAP data."""


def require(ok, code):
    if not ok:
        raise Hold(code)


def validate(value):
    require(isinstance(value, dict), "INVALID_REQUEST")
    require(set(value) == {"mode", "company", "year", "period"}, "INVALID_REQUEST")
    require(value["mode"] == "TEST_RUN", "ONLY_TEST_RUN_SUPPORTED")
    require(isinstance(value["company"], str) and value["company"] in COMPANIES, "COMPANY_NOT_VALIDATED")
    require(type(value["year"]) is int and 2000 <= value["year"] <= 2099, "INVALID_YEAR")
    require(type(value["period"]) is int and 1 <= value["period"] <= 16, "INVALID_PERIOD")
    return value


def parse_orders(text, count):
    orders = [line.strip() for line in text.splitlines() if re.fullmatch(r"[0-9]{1,12}", line.strip())]
    require(len(orders) == count == len({int(v) for v in orders}), "KOC4_ORDER_COUNT_MISMATCH")
    require(all(int(v) > 0 for v in orders), "INVALID_KOC4_ORDER")
    return orders


def koc_output(stdout, company):
    matches = re.findall(
        r"^TRIAL_KOC4_COMPLETE company=([0-9]{4}) outcome=(NO_ORDERS|KOC4_EXPORTED) orders=([0-9]+)\s*$",
        stdout, re.M)
    require(len(matches) == 1 and matches[0][0] == company, "KOC4_RESULT_UNVERIFIED")
    _, label, count = matches[0]
    require((label == "NO_ORDERS") == (int(count) == 0), "KOC4_RESULT_UNVERIFIED")
    return int(count)


def fields(rows, name):
    return [r for r in rows if r[1] == name and (r[5] or r[6])]


def variant_company(rows):
    company_rows = fields(rows, "Company code")
    require(len(company_rows) == 1 and company_rows[0][3:5] == ["I", "EQ"]
            and company_rows[0][5] in COMPANIES and not company_rows[0][6],
            "PM_SI_COMPANY_MISMATCH")
    return company_rows[0][5]


def validate_variant(rows, company):
    require(variant_company(rows) == company, "PM_SI_COMPANY_MISMATCH")
    orders = fields(rows, "Order")
    require(all(
        r[3:5] == ["I", "EQ"] and re.fullmatch(r"[0-9]{1,12}", r[5]) and not r[6] for r in orders),
        "PM_SI_ORDER_CRITERIA_UNSUPPORTED")
    return [r[5] for r in orders]


def verify_saved(before, after, expected, company, *, allow_company_change=False, trace=None):
    require(allow_company_change or variant_company(before) == company, "PM_SI_COMPANY_MISMATCH")
    got = validate_variant(after, company)
    require(len(got) == len(expected) and {int(v) for v in got} == {int(v) for v in expected},
            "PM_SI_SAVED_SCOPE_MISMATCH")
    if not allow_company_change:
        validate_variant(before, variant_company(before))
    editable = {"Order", "Company code"} if allow_company_change else {"Order"}
    other = lambda rows: Counter(tuple(r) for r in rows if r[1] not in editable)
    if other(before) != other(after):
        if trace is not None:
            trace.emit("PM_SI_FILTER_DIFF", "FAIL", code="PM_SI_OTHER_CRITERIA_CHANGED")
        raise Hold("PM_SI_OTHER_CRITERIA_CHANGED")


def classify_basic_list(tree):
    # Read only explicit Basic List status labels. A generic window title is not success.
    messages = []
    def scan(node):
        if isinstance(node, dict):
            for k, v in node.items():
                if k in ("Text", "DisplayedText") and isinstance(v, str):
                    messages.append(" ".join(v.lower().split()))
                elif isinstance(v, (dict, list)):
                    scan(v)
        elif isinstance(node, list):
            for v in node:
                scan(v)
    scan(tree)
    clean = any("processing completed with no errors" in v for v in messages)
    errors = any(
        ("processing completed with errors" in v or "completed with error" in v)
        and "no errors" not in v for v in messages)
    return "TEST_PASSED" if clean and not errors else ("TEST_EXCEPTION" if errors and not clean else "TEST_UNVERIFIED")


def order_keys(orders):
    require(all(re.fullmatch(r"[0-9]{1,12}", x) and int(x) > 0 for x in orders), "INVALID_SAP_ORDER_ENTRY")
    keys = {int(order) for order in orders}
    require(len(keys) == len(orders), "DUPLICATE_SAP_ORDER_ENTRY")
    return keys


def clipboard_matches(text, expected_keys):
    if not isinstance(text, str):
        return False
    lines = [line.strip() for line in text.strip().splitlines()]
    try:
        return order_keys(lines) == expected_keys
    except Hold:
        return False


def grid_values(grid, columns, *, skip_variant_orders=False):
    total = grid.RowCount
    step = grid.VisibleRowCount
    require(step > 0 or total == 0, "SAP_GRID_PAGING_UNVERIFIED")
    rows = []
    for pos in range(0, total, max(1, step)):
        if total > step:
            grid.FirstVisibleRow = pos
            first = grid.FirstVisibleRow
            require(first <= pos < first + step, "SAP_GRID_PAGING_UNVERIFIED")
        for i in range(pos, min(total, pos + step)):
            if skip_variant_orders and str(grid.GetCellValue(i, "TEXT")).strip() == "Order":
                rows.append(["", "Order", "", "", "", "", ""])
            else:
                rows.append([str(grid.GetCellValue(i, col)).strip() for col in columns])
    require(grid.RowCount == total and len(rows) == total, "SAP_GRID_CHANGED")
    return rows


def grid_values_without_scroll(grid, columns):
    total = grid.RowCount
    first = grid.FirstVisibleRow
    rows = [[str(grid.GetCellValue(i, name)).strip() for name in columns] for i in range(total)]
    require(grid.RowCount == total and grid.FirstVisibleRow == first, "PM_SI_GRID_CHANGED")
    return rows


def variant_display_rows(grid, *, skip_orders=False):
    # SAP ALV can return blank cells for rows not currently materialized.
    # Read each viewport and fail closed on incomplete display data.
    top = grid.FirstVisibleRow
    try:
        rows = grid_values(grid, COLS, skip_variant_orders=skip_orders)
        require(bool(rows) and all(row[1] for row in rows), "PM_SI_GRID_INCOMPLETE")
        return [row for row in rows if not skip_orders or row[1] != "Order"]
    finally:
        if grid.FirstVisibleRow != top:
            grid.FirstVisibleRow = top
            require(grid.FirstVisibleRow == top, "PM_SI_SCROLL_RESTORE_FAILED")


def single_selection_count(caption):
    if caption == "Select Single Values":
        return 0
    m = re.fullmatch(r"Select Single Values \(([0-9]+)\)", caption)
    require(m is not None, "PM_SI_ORDER_COUNT_UNVERIFIED")
    return int(m[1])


def table_orders(get_table, count_materialized=None):
    """Read reachable SAP rows, not the blank reserve included in RowCount."""
    t = get_table()
    total = t.RowCount
    visible = t.VisibleRowCount
    require(total >= 0 and visible > 0, "SAP_ORDER_PAGING_UNVERIFIED")
    if total == 0:
        return []
    bar = t.VerticalScrollbar
    maximum = bar.Maximum
    require(maximum >= 0, "SAP_ORDER_PAGING_UNVERIFIED")
    origin = bar.Position
    result = []
    try:
        # SAPLALDB advertises rows reserved for new selections; it can clamp
        # Maximum to the last populated position when the dialog gains focus.
        bar.Position = maximum
        t = get_table()
        last = t.VerticalScrollbar.Position
        require(t.RowCount == total and t.VisibleRowCount == visible and 0 <= last <= maximum,
                "SAP_ORDER_PAGING_UNVERIFIED")
        actual = count_materialized(t) if count_materialized is not None else visible
        require(0 < actual <= visible, "SAP_ORDER_PAGING_UNVERIFIED")
        end = min(total, last + actual)
        require(0 <= last < end, "SAP_ORDER_PAGING_UNVERIFIED")
        cursor = 0
        while cursor < end:
            t.VerticalScrollbar.Position = min(cursor, last)
            t = get_table()
            first = t.VerticalScrollbar.Position
            require(t.RowCount == total and t.VisibleRowCount == visible and
                    0 <= first <= cursor < first + visible, "SAP_ORDER_PAGING_UNVERIFIED")
            stop = min(end, first + visible)
            for index in range(cursor, stop):
                value = str(t.GetCell(index - first, 1).Text).strip()
                if value:
                    result.append(value)
            cursor = stop
        return result
    finally:
        get_table().VerticalScrollbar.Position = origin

@contextmanager
def clipboard_window():
    """A hidden top-level window gives EmptyClipboard a real Windows owner."""
    import ctypes
    import win32gui

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.OpenClipboard.argtypes = [ctypes.c_void_p]
    user32.OpenClipboard.restype = ctypes.c_int
    user32.GetOpenClipboardWindow.argtypes = []
    user32.GetOpenClipboardWindow.restype = ctypes.c_void_p
    hwnd = win32gui.CreateWindowEx(0, "STATIC", "", 0, 0, 0, 0, 0, 0, 0, 0, None)
    try:
        require(bool(hwnd), "WINDOWS_CLIPBOARD_OWNER_FAILED")
        yield user32, hwnd, ctypes.set_last_error, ctypes.get_last_error
    finally:
        if hwnd:
            win32gui.DestroyWindow(hwnd)


@contextmanager
def opened_clipboard(cb, phase, owner):
    user32, hwnd, clear_error, last_error = owner
    # Retry only local OpenClipboard contention. Never retry a SAP action.
    # Backoff is bounded to about six seconds per acquisition (including restore).
    for attempt in range(31):
        clear_error(0)
        if user32.OpenClipboard(hwnd):
            break
        code = last_error()
        occupied = bool(user32.GetOpenClipboardWindow())
        # A NULL clipboard opener can report no HWND; 5 is ambiguous, never
        # proof of contention or permission denial. Bound the wait either way.
        if not (code in (5, 170) or (code == 0 and occupied)) or attempt == 30:
            print(f"clipboard_open phase={phase} win32={code} attempts={attempt + 1} open_owner={int(occupied)}",
                  file=sys.stderr)
            raise Hold(f"WINDOWS_CLIPBOARD_OPEN_{phase}_FAILED")
        time.sleep(0.05 if attempt < 2 else 0.2)
    try:
        yield
    finally:
        cb.CloseClipboard()


@contextmanager
def clipboard_step(phase):
    try:
        yield
    except Hold:
        raise
    except Exception as exc:
        raise Hold(f"WINDOWS_CLIPBOARD_{phase}_FAILED") from exc


def clipboard_error_code(exc):
    # pywin32 exposes winerror, and some wrappers return the code as args[0].
    # Never log the exception text: it may contain clipboard/SAP data.
    code = getattr(exc, "winerror", None)
    if not isinstance(code, int):
        code = exc.args[0] if exc.args and isinstance(exc.args[0], int) else None
    return code if isinstance(code, int) and not isinstance(code, bool) else None


def log_clipboard_error(phase, exc, attempt):
    code = clipboard_error_code(exc)
    print(f"clipboard_write phase={phase} win32={code if code is not None else 'unknown'} "
          f"error_type={type(exc).__name__} attempt={attempt}", file=sys.stderr, flush=True)
    return code


# One additional purely local attempt for transient/ambiguous native errors.
# Invalid arguments/handles and unknown exceptions fail closed after rollback.
CLIPBOARD_WRITE_RETRY_CODES = {0, 5, 8, 14, 170}
CLIPBOARD_WRITE_MAX_ATTEMPTS = 2


@contextmanager
def sap_clipboard(orders, *, before_verify=None, write_budget=None):
    """Use one owner for the native clipboard transaction."""
    with ExitStack() as stack:
        with clipboard_step("OWNER"):
            owner = stack.enter_context(clipboard_window())
        with _sap_clipboard(orders, owner, before_verify, write_budget) as verify_content:
            yield verify_content


@contextmanager
def _sap_clipboard(orders, owner, before_verify, write_budget=None):
    """Preserve plain text and do not overwrite content written by another app."""
    import win32clipboard as cb
    import win32con as wc
    import ctypes

    sequence = ctypes.windll.user32.GetClipboardSequenceNumber
    sequence.restype = ctypes.c_uint
    plain = {1, 7, 13, 16}
    ole_metadata = {"DataObject", "Ole Private Data"}

    def formats():
        result = set()
        item = 0
        while True:
            item = cb.EnumClipboardFormats(item)
            if not item:
                return result
            result.add(item)

    def unicode_text():
        return cb.GetClipboardData(wc.CF_UNICODETEXT) if cb.IsClipboardFormatAvailable(wc.CF_UNICODETEXT) else None

    def write(value):
        cb.EmptyClipboard()
        if value is not None:
            cb.SetClipboardText(value, wc.CF_UNICODETEXT)

    with clipboard_step("SNAPSHOT"):
        with opened_clipboard(cb, "SNAPSHOT", owner):
            snapshot_text = unicode_text()
            saved_formats = formats()
        extra = saved_formats - plain
        if extra:
            require(all(f >= 49152 and cb.GetClipboardFormatName(f) in ole_metadata for f in extra),
                    "WINDOWS_CLIPBOARD_HAS_NON_TEXT_CONTENT")
            import pythoncom
            pythoncom.OleInitialize()
            try:
                data = pythoncom.OleGetClipboard()
                offered = {row[0] for row in data.EnumFormatEtc(1).Next(64)}
                require({13} <= offered <= plain, "WINDOWS_CLIPBOARD_HAS_NON_TEXT_CONTENT")
            finally:
                ctypes.windll.ole32.OleUninitialize()
    expected = "\r\n".join(orders)
    previous = None
    owned_sequence = None
    try:
        for attempt in range(1, CLIPBOARD_WRITE_MAX_ATTEMPTS + 1):
            with clipboard_step("WRITE"):
                with opened_clipboard(cb, "WRITE", owner):
                    require(formats() <= (plain | extra), "WINDOWS_CLIPBOARD_CHANGED")
                    current = unicode_text()
                    if attempt == 1:
                        require(current == snapshot_text, "WINDOWS_CLIPBOARD_CHANGED")
                        previous = current
                        require(not saved_formats or isinstance(previous, str), "WINDOWS_CLIPBOARD_TEXT_UNVERIFIED")
                    else:
                        # The previous attempt restored the original content while locked.
                        # Fail closed if the current text is no longer the restored text.
                        require(current == previous, "WINDOWS_CLIPBOARD_CHANGED")
                    if write_budget is not None:
                        require(write_budget[0] > 0, "WINDOWS_CLIPBOARD_CHANGED")
                        write_budget[0] -= 1
                    try:
                        cb.EmptyClipboard()
                    except Exception as exc:
                        # Never retry an ambiguous EmptyClipboard mutation.
                        log_clipboard_error("EMPTY", exc, attempt)
                        raise
                    try:
                        cb.SetClipboardText(expected, wc.CF_UNICODETEXT)
                    except Exception as exc:
                        code = log_clipboard_error("SET_TEXT", exc, attempt)
                        # The clipboard is still locked and only our write mutated it.
                        # A second attempt is allowed ONLY after verified restoration.
                        with clipboard_step("RESTORE"):
                            try:
                                write(previous)
                                require(unicode_text() == previous and formats() <= (plain | extra),
                                        "WINDOWS_CLIPBOARD_RESTORE_FAILED")
                            except Exception as restore_exc:
                                log_clipboard_error("ROLLBACK", restore_exc, attempt)
                                raise
                        if code not in CLIPBOARD_WRITE_RETRY_CODES or attempt == CLIPBOARD_WRITE_MAX_ATTEMPTS:
                            raise
                    else:
                        owned_sequence = sequence()
            if owned_sequence is not None:
                break
            # Release the native lock before waiting; revalidate sequence on reacquisition.
            # No SAP command or posting is retried.
            time.sleep(0.2)
        def verify_content():
            with clipboard_step("VERIFY"):
                with opened_clipboard(cb, "VERIFY", owner):
                    if unicode_text() != expected:
                        print("clipboard_retry phase=VERIFY text_match=False", file=sys.stderr, flush=True)
                        raise Hold("WINDOWS_CLIPBOARD_CHANGED")
        if before_verify is not None:
            before_verify()
        verify_content()
        yield verify_content
    finally:
        if owned_sequence is not None:
            with clipboard_step("RESTORE"):
                with opened_clipboard(cb, "RESTORE", owner):
                    # Never clear another application's newly copied content.
                    current = unicode_text()
                    if (sequence() == owned_sequence and isinstance(current, str)
                            and current.rstrip("\r\n") == expected and formats() <= (plain | extra)):
                        try:
                            write(previous)
                            require(unicode_text() == previous, "WINDOWS_CLIPBOARD_RESTORE_FAILED")
                        except Exception as exc:
                            log_clipboard_error("RESTORE", exc, 1)
                            raise


class Sap:
    def __init__(self, profile):
        import win32com.client  # Existing approved Windows SAP GUI scripting runtime.
        self.engine = win32com.client.GetObject("SAPGUI").GetScriptingEngine
        sessions = [s for c in self.engine.Children for s in c.Children]
        require(len(sessions) == 1, "SAP_EXPECTED_ONE_SESSION")
        self.s = sessions[0]
        self.profile = profile
        self.check()

    def check(self, windows=1):
        require(not self.s.Busy and self.s.Children.Count == windows, "SAP_BUSY_OR_DIALOG")
        i = self.s.Info
        require((str(i.SystemName).upper(), str(i.Client), str(i.User).upper()) ==
                (str(self.profile["system"]).upper(), str(self.profile["client"]), str(self.profile["sapUser"]).upper()),
                "SAP_PROFILE_MISMATCH")
        return i

    def f(self, path):
        v = self.s.FindById(path, False)
        require(v is not None, "SAP_SCREEN_CHANGED")
        return v

    def home(self):
        require(str(self.check().Transaction).upper() in ("SESSION_MANAGER", "SMEN"), "SAP_NOT_AT_EASY_ACCESS")

    def command(self, value):
        self.check()
        field = self.f("wnd[0]/tbar[0]/okcd")
        require(not field.Text.strip(), "SAP_COMMAND_FIELD_IN_USE")
        field.Text = value
        self.f("wnd[0]").SendVKey(0)

    def to_ko8g(self, expected):
        i = self.check()
        require(str(i.Transaction).upper() == "KOC4", "KOC4_RESULT_SCREEN_UNVERIFIED")
        g = self.f("wnd[0]/usr/cntlGRID1/shellcont/shell/shellcont[1]/shell")
        # Multi-batch KOC4 leaves the last grid open. It must be a valid subset of the aggregate.
        expected_keys = set(map(int, expected))
        visible = [r[0] for r in grid_values(g, ("AUFNR",))]
        require(all(not v or (re.fullmatch(r"[0-9]{1,12}", v) and int(v) in expected_keys) for v in visible),
                "KOC4_RESULT_SCREEN_UNVERIFIED")
        self.command("/nKO8G")
        self.main()

    def main(self, *, test_mode=True):
        i = self.check()
        require((str(i.Transaction).upper(), str(i.Program), int(i.ScreenNumber)) == ("KO8G", "SAPLKO71", 1000),
                "KO8G_PARAMETER_SCREEN_UNVERIFIED")
        require(self.f(VAR + "ctxtCODIA-VARIANT").Text.strip() == "PM SI", "PM_SI_NOT_SELECTED")
        require(bool(self.f("wnd[0]/usr/chkLKO74-TESTLAUF").Selected) == test_mode, "KO8G_RUN_MODE_UNVERIFIED")
        require(not self.f("wnd[0]/usr/chkLKO74-BATCH").Selected, "BACKGROUND_NOT_ALLOWED")

    def read_variant(self, *, skip_orders=False):
        self.main()
        self.f(VAR + "btnVAR_SHOW").Press()
        i = self.check()
        require((str(i.Program), int(i.ScreenNumber)) == ("SAPLSVAR", 279), "PM_SI_DISPLAY_UNVERIFIED")
        g = self.f("wnd[0]/usr/cntlALV_CONTAINER_3/shellcont/shell")
        try:
            rows = variant_display_rows(g, skip_orders=skip_orders)
        finally:
            self.f("wnd[0]/tbar[0]/btn[3]").Press()
        self.main()
        return rows

    def set_period(self, request):
        self.main()
        f = self.f("wnd[0]/usr/ctxtLKO74-PERIO")
        y = self.f("wnd[0]/usr/txtLKO74-GJAHR")
        f.Text = f'{request["period"]:02d}'
        y.Text = str(request["year"])
        require(int(f.Text) == request["period"] and int(y.Text) == request["year"], "KO8G_PERIOD_MISMATCH")
        p = self.f("wnd[0]/usr/ctxtLKO74-BUPERIO").Text.strip()
        require(not p or (p.isdecimal() and int(p) == request["period"]), "KO8G_POSTING_PERIOD_MISMATCH")

    def order_rows_visible(self, table):
        # Read control IDs only. Blank SAP reserve rows are not always materialized.
        tree = json.loads(self.s.GetObjectTree(table.Id, ["Id"]))
        found = []
        prefix = str(table.Id) + "/"
        def collect(node):
            if isinstance(node, dict):
                key = node.get("Id", "")
                if isinstance(key, str) and key.startswith(prefix):
                    match = re.fullmatch(r"ctxtRSCSEL-SLOW_I\[1,(\d+)\]", key[len(prefix):])
                    if match:
                        found.append(int(match[1]))
                for value in node.values():
                    collect(value)
            elif isinstance(node, list):
                for value in node:
                    collect(value)
        collect(tree)
        require(sorted(found) == list(range(len(found))), "SAP_ORDER_FIELDS_UNVERIFIED")
        return len(found)

    def wait_order_dialog_ready(self, table_path):
        # Poll only Busy, up to three seconds. No retries of SAP commands.
        for attempt in range(31):
            if not self.s.Busy:
                break
            if attempt == 30:
                raise Hold("SAP_ORDER_DIALOG_READY_TIMEOUT")
            time.sleep(0.1)
        return self.checked_order_dialog_upload(table_path)

    def checked_order_dialog_upload(self, table_path):
        """Check the exact modal immediately; do not wait or retry here."""
        self.check(2)
        require(self.f("wnd[1]").Text == "Multiple Selection for Order", "PM_SI_ORDER_DIALOG_UNVERIFIED")
        require(self.f(table_path).Type == "GuiTableControl", "SAP_ORDER_FIELDS_UNVERIFIED")
        upload = self.f("wnd[1]/tbar[0]/btn[24]")
        # SAP may append a keyboard-shortcut hint; the control label is exact.
        tooltip = upload.Tooltip.strip().split(" (", 1)[0].rstrip()
        require(" ".join(tooltip.split()) == "Upload from clipboard", "PM_SI_BULK_BUTTON_UNVERIFIED")
        return upload

    def paste_orders_from_clipboard(self, expected, table_path):
        def checked(read):
            try:
                return read(table_path)
            except Hold:
                raise
            except Exception as exc:
                raise Hold("SAP_ORDER_DIALOG_READY_CHECK_FAILED") from exc

        # One initial copy and up to two more attempts, all before pressing SAP Paste.
        write_budget = [3]
        for attempt in range(1, 4):
            with ExitStack() as prepared:
                try:
                    verify_content = prepared.enter_context(sap_clipboard(
                        expected, before_verify=lambda: checked(self.wait_order_dialog_ready),
                        write_budget=write_budget))
                    upload = checked(self.checked_order_dialog_upload)
                    verify_content()
                except Hold as exc:
                    if str(exc) != "WINDOWS_CLIPBOARD_CHANGED" or attempt == 3 or not write_budget[0]:
                        raise
                else:
                    # Nothing between final comparison and this one Paste except releasing the clipboard lock.
                    try:
                        upload.Press()
                    except Exception as exc:
                        raise Hold("PM_SI_CLIPBOARD_UPLOAD_FAILED") from exc
                    return
            print(f"clipboard_retry phase=BEFORE_PASTE attempt={attempt} remaining_writes={write_budget[0]}",
                  file=sys.stderr, flush=True)
            time.sleep(0.2)

    def paste_production_orders(self, orders, table_path):
        """Overwrite without reading or restoring old clipboard contents."""
        import win32clipboard as cb
        import win32con as wc

        payload = "\r\n".join(orders)
        keys = order_keys(orders)
        with clipboard_window() as owner:
            self.wait_order_dialog_ready(table_path)
            for attempt in range(1, 4):
                try:
                    with clipboard_step("WRITE"):
                        with opened_clipboard(cb, "WRITE", owner):
                            cb.EmptyClipboard()
                            cb.SetClipboardText(payload, wc.CF_UNICODETEXT)
                except Hold as exc:
                    if attempt == 3 or str(exc) == "WINDOWS_CLIPBOARD_OPEN_WRITE_FAILED":
                        raise
                else:
                    upload = self.checked_order_dialog_upload(table_path)
                    with clipboard_step("VERIFY"):
                        with opened_clipboard(cb, "VERIFY", owner):
                            fresh = (cb.GetClipboardData(wc.CF_UNICODETEXT)
                                     if cb.IsClipboardFormatAvailable(wc.CF_UNICODETEXT) else None)
                    if clipboard_matches(fresh, keys):
                        try:
                            upload.Press()
                        except Exception as exc:
                            raise Hold("PM_SI_CLIPBOARD_UPLOAD_FAILED") from exc
                        return
                    if attempt == 3:
                        raise Hold("WINDOWS_CLIPBOARD_CHANGED")
                print(f"clipboard_retry phase=BEFORE_PASTE attempt={attempt}", file=sys.stderr, flush=True)
                time.sleep(0.2)

    def save_orders(self, company, prior, expected, *, previous_company=None, force_clipboard=False):
        self.main()
        self.f(VAR + "btnVAR_UPDATE").Press()
        i = self.check()
        require((str(i.Program), int(i.ScreenNumber)) == ("RKOSEL00", 1000), "PM_SI_EDIT_UNVERIFIED")
        previous_company = company if previous_company is None else previous_company
        company_low = self.f("wnd[0]/usr/ctxtBUKRS-LOW")
        require(previous_company in COMPANIES and company in COMPANIES
                and company_low.Text.strip() == previous_company
                and not self.f("wnd[0]/usr/ctxtBUKRS-HIGH").Text.strip(), "PM_SI_COMPANY_MISMATCH")
        if previous_company != company:
            require(company_low.Changeable, "PM_SI_COMPANY_NOT_EDITABLE")
            company_low.Text = company
            require(company_low.Text.strip() == company, "PM_SI_COMPANY_NOT_CHANGED")
        self.f("wnd[0]/usr/btn%_AUFNR_%_APP_%-VALU_PUSH").Press()
        self.check(2)
        require(self.f("wnd[1]").Text == "Multiple Selection for Order", "PM_SI_ORDER_DIALOG_UNVERIFIED")
        table_path = "wnd[1]/usr/tabsTAB_STRIP/tabpSIVA/ssubSCREEN_HEADER:SAPLALDB:3010/tblSAPLALDBSINGLE"
        table = lambda: self.f(table_path)
        if force_clipboard:
            self.checked_order_dialog_upload(table_path)
        else:
            require(order_keys(table_orders(table, self.order_rows_visible)) == order_keys(prior), "PM_SI_CONCURRENT_CHANGE")
        self.f("wnd[1]/tbar[0]/btn[16]").Press()
        if not force_clipboard:
            require(not table_orders(table, self.order_rows_visible), "PM_SI_OLD_ORDERS_NOT_CLEARED")
        upload = self.f("wnd[1]/tbar[0]/btn[24]")
        require("Upload from clipboard" in upload.Tooltip, "PM_SI_BULK_BUTTON_UNVERIFIED")
        current = table()
        direct_page = (not force_clipboard and len(expected) <= current.VisibleRowCount
                       and self.order_rows_visible(current) >= len(expected))
        if direct_page:
            require(current.VerticalScrollbar.Position == 0, "SAP_ORDER_FIRST_PAGE_UNVERIFIED")
            for i, order in enumerate(expected):
                field = table().GetCell(i,1)
                require(field.Type == "GuiCTextField" and field.Changeable and not str(field.Text).strip(),
                        "SAP_ORDER_CELL_UNVERIFIED")
                field.Text = order
        elif force_clipboard:
            self.paste_production_orders(expected, table_path)
        else:
            self.paste_orders_from_clipboard(expected, table_path)
        self.check(2)
        if direct_page:
            # We verified the whole table empty before entry and only edited this page.
            current = table()
            require(current.VerticalScrollbar.Position == 0, "SAP_ORDER_FIRST_PAGE_UNVERIFIED")
            actual = [str(current.GetCell(i, 1).Text).strip()
                      for i in range(self.order_rows_visible(current))]
            require(order_keys([x for x in actual if x]) == order_keys(expected), "PM_SI_ORDER_INPUT_MISMATCH")
        else:
            caption = self.f("wnd[1]/usr/tabsTAB_STRIP/tabpSIVA").Text
            require(single_selection_count(caption) == len(expected), "PM_SI_ORDER_COUNT_MISMATCH")
        # Verify the complete persisted set from the variant display before Test Run.
        self.f("wnd[1]/tbar[0]/btn[8]").Press()  # Copy selection, not KO8G Execute.
        i = self.check()
        require(str(i.Program) == "RKOSEL00", "PM_SI_EDIT_UNVERIFIED")
        self.f("wnd[0]/tbar[1]/btn[18]").Press()
        i = self.check()
        require((str(i.Program), int(i.ScreenNumber)) == ("SAPLSVAR", 281)
                and self.f("wnd[0]/usr/ctxtRSVAR-VARIANT").Text.strip() == "PM SI", "PM_SI_SAVE_SCREEN_UNVERIFIED")
        self.f("wnd[0]/tbar[0]/btn[11]").Press()
        i = self.check(2)
        yes = self.f("wnd[1]/usr/btnBUTTON_1")
        require(str(i.Program) == "SAPLSPO1" and self.f("wnd[1]").Text == "Overwrite variant"
                and yes.Tooltip == "Yes", "PM_SI_SAVE_CONFIRMATION_UNVERIFIED")
        yes.Press()
        require(str(self.check().Program) == "RKOSEL00", "PM_SI_SAVE_RESULT_UNVERIFIED")
        status = self.f("wnd[0]/sbar")
        require(status.MessageType == "S" and "PM SI" in status.Text and "saved" in status.Text.lower(),
                "PM_SI_SAVE_RESULT_UNVERIFIED")
        self.f("wnd[0]/tbar[0]/btn[3]").Press()
        self.main()

    def prepare(self, request, orders, work, *, allow_company_change=False, force_clipboard=False):
        self.to_ko8g(orders)
        self.set_period(request)
        baseline = self.read_variant(skip_orders=True) if force_clipboard else self.read_variant()
        old_company = variant_company(baseline) if allow_company_change else request["company"]
        prior = [] if force_clipboard else validate_variant(baseline, old_company)
        write_once(work / "variant-before.private.json", baseline)
        if force_clipboard or old_company != request["company"] or set(map(int, prior)) != set(map(int, orders)):
            # The hidden Windows worker may not have a visible stderr console.
            # Persist diagnostics locally, before the posting-permit boundary.
            with (work / "clipboard.private.log").open("x", encoding="utf-8") as diagnostic, redirect_stderr(diagnostic):
                if allow_company_change or force_clipboard:
                    self.save_orders(request["company"], prior, orders, previous_company=old_company, force_clipboard=force_clipboard)
                else:
                    self.save_orders(request["company"], prior, orders)
        verify_saved(baseline, self.read_variant(), orders, request["company"], allow_company_change=allow_company_change)
        self.set_period(request)
        self.f("wnd[0]/usr/chkLKO74-LIST").Selected = True

    def test(self, request, orders, work):
        self.prepare(request, orders, work)
        self.main()  # Recheck the checkbox immediately before the only Execute call.
        execute = self.f("wnd[0]/tbar[1]/btn[8]")
        require(execute.Tooltip.startswith("Execute"), "KO8G_EXECUTE_UNVERIFIED")
        write_once(work / "test-attempt.private.json", {"mode": "TEST_RUN", "orders": len(orders)})
        execute.Press()
        i = self.check()
        require(str(i.Program) == "SAPLOBJ1_PROCESSING_LOG" and "Basic list" in self.f("wnd[0]").Text,
                "KO8G_TEST_OUTCOME_UNVERIFIED")
        payload = json.loads(self.s.GetObjectTree(self.f("wnd[0]").Id, ["Id", "Text", "DisplayedText"]))
        write_once(work / "ko8g-evidence.private.json", payload)
        return classify_basic_list(payload)


def write_once(path, content):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(content, stream, ensure_ascii=False)


def extract_orders(args, request, source, report, *, txt_only=False):
    engine = args.work / source.name
    shutil.copyfile(source, engine)
    require(hashlib.sha256(engine.read_bytes()).hexdigest() == KOC_SHA, "KOC4_ENGINE_HASH_MISMATCH")
    host = Path(os.environ["SystemRoot"]) / "System32" / "cscript.exe"
    command = [str(host), "//nologo", "//T:3600", str(engine)]
    if txt_only:
        command.append("--txt-only")
    proc = subprocess.run(command,
                          input=f'{request["company"]}\n{request["period"]}\n{request["year"]}\n1\n',
                          capture_output=True, text=True, errors="replace", timeout=3620,
                          creationflags=subprocess.CREATE_NO_WINDOW)
    (args.work / "koc4.private.log").write_text(proc.stdout + "\n" + proc.stderr, encoding="utf-8")
    require(proc.returncode == 0, "KOC4_SCRIPT_FAILED")
    count = koc_output(proc.stdout, request["company"])
    report["orders"] = count
    if count == 0:
        report["status"] = "NO_ORDERS"
        return []
    year_period = f'{request["year"]}{request["period"]:02d}'
    company = request["company"]
    order_file = args.work / f"KOC4_Orders_{company}_{year_period}.txt"
    require(order_file.is_file(), "KOC4_ARTIFACTS_MISSING")
    artifacts = []
    if not txt_only:
        workbook = list(args.work.glob(f"KOC4_FULL_{company}_{year_period}_*.xlsx"))
        require(len(workbook) == 1, "KOC4_ARTIFACTS_MISSING")
        with ZipFile(workbook[0]) as z:
            require(z.testzip() is None and b'Order_Unik' in z.read("xl/workbook.xml"), "KOC4_WORKBOOK_UNVERIFIED")
        artifacts.append(workbook[0].name)
    orders = parse_orders(order_file.read_text(encoding="utf-8-sig"), count)
    report["artifacts"] = artifacts + [order_file.name]
    return orders


def run(args):
    request = validate(json.loads(args.request.read_text(encoding="utf-8-sig")))
    require(args.work.is_absolute() and not args.work.exists() and args.work.parent.is_dir(), "WORK_DIRECTORY_NOT_FRESH")
    config = json.loads(args.config.read_text(encoding="utf-8-sig"))
    source = Path(config["koc4Script"])
    profile_path = Path(config["sapProfile"])
    require(source.is_absolute() and source.is_file() and source.name == "Settlement_Uji_KOC4.vbs" and
            profile_path.is_absolute(), "UNAPPROVED_LOCAL_ENGINE")
    require(hashlib.sha256(source.read_bytes()).hexdigest() == KOC_SHA, "KOC4_ENGINE_HASH_MISMATCH")
    sap = Sap(json.loads(profile_path.read_text(encoding="utf-8-sig")))
    sap.home()
    args.work.mkdir()
    report = {**request, "status": "HELD", "orders": None, "artifacts": []}
    code = 2
    try:
        orders = extract_orders(args, request, source, report)
        if not orders:
            return 0

        # No concurrent HPP/Settlement worker may use this SAP session. Queue integration must hold the device lock.
        report["status"] = sap.test(request, orders, args.work)
        report["artifacts"].append("ko8g-evidence.private.json")
        code = 0 if report["status"] == "TEST_PASSED" else 2
    except (subprocess.TimeoutExpired, Hold) as exc:
        report["reason"] = str(exc) if isinstance(exc, Hold) else "KOC4_TIMEOUT"
    except Exception as exc:
        report["reason"] = "SAP_OR_LOCAL_FAILURE_" + re.sub(r"[^A-Z0-9_]", "_", type(exc).__name__.upper())
    finally:
        if report["status"] == "HELD" and (args.work / "test-attempt.private.json").exists():
            report["status"] = "TEST_UNVERIFIED"
        write_once(args.work / "result.json", report)
    return code


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--request", required=True, type=Path)
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--work", required=True, type=Path)
    try:
        return run(parser.parse_args())
    except Hold as exc:
        print(str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
