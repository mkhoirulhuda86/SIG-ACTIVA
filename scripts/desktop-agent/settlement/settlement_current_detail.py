"""Capture the result's own read-only Detail Lists view for exact-run FI validation."""
import hashlib
import json
import re
import subprocess
import sys
import time
from itertools import islice
from pathlib import Path

POST_PROGRAM = 'SAPLOBJ1_PROCESSING_LOG'
MENU_SUFFIX = '/mbar/menu[2]/menu[1]'
MENU_LABEL = 'Detail lists'


def _properties(node):
    if not isinstance(node, dict):
        return
    props = node.get('properties')
    if isinstance(props, dict):
        yield props
    for child in node.get('children', ()):
        yield from _properties(child)


def exact_detail_menu(tree, window_id):
    """Require both the observed menu position and its text on the exact run screen."""
    candidates = [p.get('Id') for p in _properties(tree)
                  if str(p.get('Text', '')).strip().casefold() == MENU_LABEL.casefold()
                  and p.get('Id') == window_id + MENU_SUFFIX]
    return candidates[0] if len(candidates) == 1 else None


def open_current_detail(sap, basic_tree):
    """Never Execute or infer FI references from arbitrary fields of an unseen layout."""
    if bool(sap.s.Busy) or sap.f('wnd[0]').Text != 'Actual Settlement: Orders Basic list':
        return None
    main = sap.f('wnd[0]')
    if str(sap.check().Program) != POST_PROGRAM or sap.f('wnd[0]').Id != main.Id:
        return None
    control = exact_detail_menu(basic_tree, main.Id)
    if not control:
        return None
    detail = sap.f(control)
    if str(detail.Type) != 'GuiMenu' or str(detail.Text).strip().casefold() != MENU_LABEL.casefold():
        return None
    detail.Select()
    deadline = time.monotonic() + 2
    while True:
        if not bool(sap.s.Busy):
            active = sap.s.ActiveWindow
            if active.Id != main.Id or active.Text != 'Actual Settlement: Orders Basic list':
                break
        if time.monotonic() >= deadline:
            return None
        time.sleep(0.1)
    if not re.fullmatch(re.escape(main.Id.rsplit('/', 1)[0]) + r'/wnd\[\d+\]', str(active.Id)):
        return None
    return active


def capture_current_detail(sap, basic_tree, active=None):
    active = active if active is not None else open_current_detail(sap,basic_tree)
    if active is None:
        return None
    result = {'tree': json.loads(sap.s.GetObjectTree(active.Id, ['Id', 'Type', 'Name', 'Text', 'DisplayedText', 'Title'])), 'grids': []}
    # A GuiGridView structure alone does not contain cell values. Sample a tiny
    # bounded slice, without selecting a row, executing, or interpreting values.
    for props in _properties(result['tree']):
        grid_id = props.get('Id')
        if len(result['grids']) >= 2:
            break
        if not isinstance(grid_id, str) or not grid_id.startswith(active.Id + '/usr/') or props.get('Type') not in ('GuiGridView', 'GuiShell'):
            continue
        try:
            grid = sap.f(grid_id)
            if str(grid.Type) != 'GuiGridView' and str(getattr(grid, 'SubType', '')) != 'GridView':
                continue
            col_order = grid.ColumnOrder
            columns = [str(col)[:80] for col in islice(col_order, 24)]
            row_count = int(grid.RowCount)
            rows = [[str(grid.GetCellValue(i, col))[:200] for col in columns] for i in range(max(0, min(row_count, 3)))]
            result['grids'].append({'id': grid_id, 'rowCount': row_count, 'columns': columns, 'sampleRows': rows})
        except Exception:
            continue
    return result


def capture_with_deadline(work, profile_path, job_id, manifest, mapping=None, diagnostic=False):
    # Separate read-only process so a stalled COM call cannot invalidate posting.
    script = Path(__file__).resolve()
    try:
        subprocess.run([sys.executable, '-B', str(script), str(work), str(profile_path), job_id, manifest,
                        json.dumps({'mapping':mapping,'diagnostic':diagnostic},separators=(',',':'))],
                       check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=12,
                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    except (OSError, subprocess.SubprocessError):
        pass


def worker(work, profile_path, job_id, manifest, policy):
    from settlement_test_adapter import Sap, write_once
    if not work.is_absolute() or work.name != job_id or not profile_path.is_absolute():
        return
    attempt = json.loads((work/'actual-attempt.private.json').read_text(encoding='utf-8'))
    terminal = json.loads((work/'result.json').read_text(encoding='utf-8'))
    if attempt.get('job') != job_id or attempt.get('manifest') != manifest or terminal.get('status') not in ('ACTUAL_COMPLETED','ACTUAL_EXCEPTION'):
        return
    original = json.loads((work/'ko8g-actual-evidence.private.json').read_text(encoding='utf-8'))
    sap = Sap(json.loads(profile_path.read_text(encoding='utf-8-sig')))
    main = sap.f('wnd[0]')
    current = json.loads(sap.s.GetObjectTree(main.Id, ['Id','Text','DisplayedText']))
    if current != original:
        return
    active=open_current_detail(sap,original)
    if active is None:
        return
    if policy["mapping"] is not None:
        from settlement_ko8g_exact import read_exact_rows
        try:
            scope=json.loads((work/'fi-scope.private.json').read_text(encoding='utf-8'))
            req={k:scope[k] for k in ("company","year","period")}
            req["mode"]="ACTUAL_RUN"
            digest=hashlib.sha256(json.dumps({"scope":req,"orders":sorted(map(int,scope["orderIds"]))},
                                              separators=(",",":"),sort_keys=True).encode()).hexdigest()
            if (scope["jobId"],scope["manifest"],digest,len(scope["orderIds"])) != (job_id,manifest,manifest,attempt["orders"]):
                return
            tree=json.loads(sap.s.GetObjectTree(active.Id,["Id","Type"]))
            rows=read_exact_rows(sap,active,tree,policy["mapping"],scope["orderIds"])
            write_once(work/'fi-exact-scope.private.json',
                       {**scope,"provenance":"EXACT_KO8G_EXECUTION","currentCo":rows})
        except Exception:
            pass  # No partial or guessed exact scope.
    if policy["diagnostic"]:
        observed=capture_current_detail(sap,original,active)
        if observed is not None:
            write_once(work/'ko8g-current-detail.private.json',
                       {'kind':'DIAGNOSTIC_ONLY','jobId':job_id,'manifest':manifest,'detail':observed})
    expected=policy["mapping"]
    # Close only a positively identified reviewed result modal (not an arbitrary dialog).
    if (expected is not None and expected["window"]=="wnd[1]" and not bool(sap.s.Busy)
        and sap.s.ActiveWindow.Id==active.Id and active.Text==expected["title"]):
        detail_info=sap.check(2)
        if (str(detail_info.Transaction)==expected["transaction"] and str(detail_info.Program)==expected["program"]
            and int(detail_info.ScreenNumber)==int(expected["screen"]) and active.Type=="GuiModalWindow"):
            active.Close()


if __name__ == '__main__':
    if len(sys.argv) == 6:
        worker(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4], json.loads(sys.argv[5]))
