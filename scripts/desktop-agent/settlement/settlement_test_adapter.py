"""Local Settlement Test Run adapter. No Actual Run, cloud upload, or retries."""
from __future__ import annotations
import argparse
from collections import Counter
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from zipfile import ZipFile

KOC_SHA = "1576aa06fa8d66bb85238bd27a9a4da7009e7643cd21474b6ef04f998847830f"
COMPANIES = {"7000", "2000"}
VAR = "wnd[0]/usr/subBLOCK1:SAPLKASS:0100/"
COLS = ("SCREEN", "TEXT", "KIND", "SIGN", "OPTION", "LOW", "HIGH")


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


def validate_variant(rows, company):
    company_rows = fields(rows, "Company code")
    require(len(company_rows) == 1 and company_rows[0][3:] == ["I", "EQ", company, ""],
            "PM_SI_COMPANY_MISMATCH")
    orders = fields(rows, "Order")
    require(all(
        r[3:5] == ["I", "EQ"] and re.fullmatch(r"[0-9]{1,12}", r[5]) and not r[6] for r in orders),
        "PM_SI_ORDER_CRITERIA_UNSUPPORTED")
    return [r[5] for r in orders]


def verify_saved(before, after, expected, company):
    got = validate_variant(after, company)
    require(len(got) == len(expected) and {int(v) for v in got} == {int(v) for v in expected},
            "PM_SI_SAVED_SCOPE_MISMATCH")
    other = lambda rows: Counter(tuple(r) for r in rows if r[1] != "Order")
    require(other(before) == other(after), "PM_SI_OTHER_CRITERIA_CHANGED")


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


def grid_values(grid, columns):
    total = grid.RowCount
    step = grid.VisibleRowCount
    require(step > 0 or total == 0, "SAP_GRID_PAGING_UNVERIFIED")
    rows = []
    for pos in range(0, total, max(1, step)):
        if total > step:
            grid.FirstVisibleRow = pos
            first = grid.FirstVisibleRow
            require(first <= pos < first + step, "SAP_GRID_PAGING_UNVERIFIED")
        rows.extend([[str(grid.GetCellValue(i, col)).strip() for col in columns]
                     for i in range(pos, min(total, pos + step))])
    require(grid.RowCount == total and len(rows) == total, "SAP_GRID_CHANGED")
    return rows


def table_orders(get_table):
    """SAP table cells use viewport-relative indices; reacquire COM after scroll."""
    t = get_table()
    total = t.RowCount
    result = []
    cursor = 0
    while cursor < total:
        t.VerticalScrollbar.Position = cursor
        t = get_table()
        first = t.VerticalScrollbar.Position
        visible = t.VisibleRowCount
        require(t.RowCount == total and first <= cursor < first + visible, "SAP_ORDER_PAGING_UNVERIFIED")
        stop = min(total, first + visible)
        for index in range(cursor, stop):
            value = str(t.GetCell(index - first, 1).Text).strip()
            if value:
                result.append(value)
        cursor = stop
    t.VerticalScrollbar.Position = 0
    return result


@contextmanager
def sap_clipboard(orders):
    """Preserve existing text; leave concurrent clipboard changes untouched."""
    import win32clipboard as cb
    import win32con
    cb.OpenClipboard()
    try:
        allowed = {1, 7, 13, 16}  # standard text representations and locale
        fmt = cb.EnumClipboardFormats(0)
        while fmt:
            require(fmt in allowed, "WINDOWS_CLIPBOARD_HAS_NON_TEXT_CONTENT")
            fmt = cb.EnumClipboardFormats(fmt)
        previous = cb.GetClipboardData(win32con.CF_UNICODETEXT) if cb.IsClipboardFormatAvailable(
            win32con.CF_UNICODETEXT) else None
        cb.EmptyClipboard()
        cb.SetClipboardText("\r\n".join(orders), win32con.CF_UNICODETEXT)
        written = cb.GetClipboardSequenceNumber()
    finally:
        cb.CloseClipboard()
    try:
        yield
    finally:
        if cb.GetClipboardSequenceNumber() == written:
            cb.OpenClipboard()
            try:
                if cb.GetClipboardSequenceNumber() == written:
                    cb.EmptyClipboard()
                    if previous is not None:
                        cb.SetClipboardText(previous, win32con.CF_UNICODETEXT)
            finally:
                cb.CloseClipboard()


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

    def main(self):
        i = self.check()
        require((str(i.Transaction).upper(), str(i.Program), int(i.ScreenNumber)) == ("KO8G", "SAPLKO71", 1000),
                "KO8G_PARAMETER_SCREEN_UNVERIFIED")
        require(self.f(VAR + "ctxtCODIA-VARIANT").Text.strip() == "PM SI", "PM_SI_NOT_SELECTED")
        require(self.f("wnd[0]/usr/chkLKO74-TESTLAUF").Selected, "TEST_RUN_NOT_CHECKED")
        require(not self.f("wnd[0]/usr/chkLKO74-BATCH").Selected, "BACKGROUND_NOT_ALLOWED")

    def read_variant(self):
        self.main()
        self.f(VAR + "btnVAR_SHOW").Press()
        i = self.check()
        require((str(i.Program), int(i.ScreenNumber)) == ("SAPLSVAR", 279), "PM_SI_DISPLAY_UNVERIFIED")
        g = self.f("wnd[0]/usr/cntlALV_CONTAINER_3/shellcont/shell")
        rows = grid_values(g, COLS)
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

    def save_orders(self, company, prior, expected):
        self.main()
        self.f(VAR + "btnVAR_UPDATE").Press()
        i = self.check()
        require((str(i.Program), int(i.ScreenNumber)) == ("RKOSEL00", 1000), "PM_SI_EDIT_UNVERIFIED")
        require(self.f("wnd[0]/usr/ctxtBUKRS-LOW").Text.strip() == company
                and not self.f("wnd[0]/usr/ctxtBUKRS-HIGH").Text.strip(), "PM_SI_COMPANY_MISMATCH")
        self.f("wnd[0]/usr/btn%_AUFNR_%_APP_%-VALU_PUSH").Press()
        self.check(2)
        require(self.f("wnd[1]").Text == "Multiple Selection for Order", "PM_SI_ORDER_DIALOG_UNVERIFIED")
        table_path = "wnd[1]/usr/tabsTAB_STRIP/tabpSIVA/ssubSCREEN_HEADER:SAPLALDB:3010/tblSAPLALDBSINGLE"
        table = lambda: self.f(table_path)
        require(order_keys(table_orders(table)) == order_keys(prior), "PM_SI_CONCURRENT_CHANGE")
        self.f("wnd[1]/tbar[0]/btn[16]").Press()
        require(not table_orders(table), "PM_SI_OLD_ORDERS_NOT_CLEARED")
        upload = self.f("wnd[1]/tbar[0]/btn[24]")
        require("Upload from clipboard" in upload.Tooltip, "PM_SI_BULK_BUTTON_UNVERIFIED")
        with sap_clipboard(expected):
            upload.Press()
        self.check(2)
        require(order_keys(table_orders(table)) == order_keys(expected), "PM_SI_ORDER_INPUT_MISMATCH")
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

    def test(self, request, orders, work):
        self.to_ko8g(orders)
        self.set_period(request)
        baseline = self.read_variant()
        prior = validate_variant(baseline, request["company"])
        write_once(work / "variant-before.private.json", baseline)
        if set(map(int, prior)) != set(map(int, orders)):
            self.save_orders(request["company"], prior, orders)
        verify_saved(baseline, self.read_variant(), orders, request["company"])
        self.set_period(request)
        self.f("wnd[0]/usr/chkLKO74-LIST").Selected = True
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
        engine = args.work / source.name
        shutil.copyfile(source, engine)
        require(hashlib.sha256(engine.read_bytes()).hexdigest() == KOC_SHA, "KOC4_ENGINE_HASH_MISMATCH")
        host = Path(os.environ["SystemRoot"]) / "System32" / "cscript.exe"
        proc = subprocess.run([str(host), "//nologo", "//T:900", str(engine)],
                              input=f'{request["company"]}\n{request["period"]}\n{request["year"]}\n1\n',
                              capture_output=True, text=True, errors="replace", timeout=920,
                              creationflags=subprocess.CREATE_NO_WINDOW)
        (args.work / "koc4.private.log").write_text(proc.stdout + "\n" + proc.stderr, encoding="utf-8")
        require(proc.returncode == 0, "KOC4_SCRIPT_FAILED")
        count = koc_output(proc.stdout, request["company"])
        report["orders"] = count
        if count == 0:
            report["status"] = "NO_ORDERS"
            return 0
        year_period = f'{request["year"]}{request["period"]:02d}'
        company = request["company"]
        order_file = args.work / f"KOC4_Orders_{company}_{year_period}.txt"
        workbook = list(args.work.glob(f"KOC4_FULL_{company}_{year_period}_*.xlsx"))
        require(len(workbook) == 1 and order_file.is_file(), "KOC4_ARTIFACTS_MISSING")
        with ZipFile(workbook[0]) as z:
            require(z.testzip() is None and b'Order_Unik' in z.read("xl/workbook.xml"), "KOC4_WORKBOOK_UNVERIFIED")
        orders = parse_orders(order_file.read_text(encoding="utf-8-sig"), count)
        report["artifacts"] = [workbook[0].name, order_file.name]

        # No concurrent HPP/Settlement worker may use this SAP session. Queue integration must hold the device lock.
        report["status"] = sap.test(request, orders, args.work)
        report["artifacts"].append("ko8g-evidence.private.json")
        code = 0 if report["status"] == "TEST_PASSED" else 2
    except (subprocess.TimeoutExpired, Hold) as exc:
        report["reason"] = str(exc) if isinstance(exc, Hold) else "KOC4_TIMEOUT"
    except Exception as exc:
        report["reason"] = "SAP_OR_LOCAL_FAILURE_" + type(exc).__name__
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
