"""Handle the explicitly authorized SGG parameter modal on KOB1 entry only."""
import re
from time import monotonic, sleep

TITLE = "set controlling area"
SAVE = "save as user parameters"


def _all_controls(root, *, limit=80):
    queue = [root]
    result = []
    while queue:
        if len(result) >= limit:
            raise RuntimeError("FI_READ_AREA_DIALOG_STRUCTURE")
        control = queue.pop(0)
        result.append(control)
        children = getattr(control, "Children", None)
        if children is not None:
            if children.Count > limit or len(queue) + children.Count + len(result) > limit:
                raise RuntimeError("FI_READ_AREA_DIALOG_STRUCTURE")
            queue.extend(children(i) for i in range(children.Count))
    return result


def continue_kob1_entry(sap, area, deadline, *, clock=monotonic, pause=sleep):
    if area != "SGG":
        raise RuntimeError("FI_READ_AREA_NOT_ALLOWED")
    finish = min(deadline, clock()+6)
    session = sap.s
    while clock() < finish:
        if not session.Busy:
            count = session.Children.Count
            if count == 1:
                sap.f("wnd[0]/usr/ctxtR_BUDAT-LOW")
                return False
            if count != 2:
                raise RuntimeError("FI_READ_UNEXPECTED_SAP_DIALOG")
            modal = sap.f("wnd[1]")
            if modal.Type != "GuiModalWindow" or str(modal.Text).strip().casefold() != TITLE:
                raise RuntimeError("FI_READ_UNEXPECTED_SAP_DIALOG")
            if str(sap.check(2).Transaction).strip().upper() != "KOB1":
                raise RuntimeError("FI_READ_AREA_WRONG_TRANSACTION")
            controls = _all_controls(modal)
            fields = [c for c in controls if c.Type in {"GuiCTextField", "GuiTextField"}
                      and re.search(r"(?:^|[-_/])KOKRS$", str(c.Name).upper())]
            buttons = [c for c in controls if c.Type == "GuiButton"
                       and str(c.Tooltip).strip().casefold() == SAVE]
            if len(fields) != 1 or len(buttons) != 1 or not fields[0].Changeable:
                raise RuntimeError("FI_READ_AREA_DIALOG_STRUCTURE")
            fields[0].Text = area
            if str(fields[0].Text).strip().upper() != area:
                raise RuntimeError("FI_READ_AREA_FIELD_UNVERIFIED")
            buttons[0].Press()
            return True
        remaining = finish-clock()
        if remaining > 0:
            pause(min(0.15, remaining))
    raise RuntimeError("FI_READ_SAP_NOT_READY")
