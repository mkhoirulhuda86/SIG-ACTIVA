"""Pacing for the optional, read-only SAP transport. Use under a hard process watchdog."""
from time import monotonic, sleep


def wait_until_ready(sap, transaction, windows, deadline, *, step_timeout=6.0,
                     poll_interval=0.15, clock=monotonic, pause=sleep):
    """Do not send more commands while SAP is busy. Abort an unexpected dialog."""
    finish = min(deadline, clock() + step_timeout)
    session = sap.s
    while clock() < finish:
        # Busy goes first. No Info or Children requests while SAP is known busy.
        # Any individual COM call can still block; the parent watchdog owns that case.
        if not session.Busy:
            actual_windows = session.Children.Count
            if actual_windows == windows:
                # Revalidates exact configured system/client/user before reading the report.
                try:
                    info = sap.check(windows)
                except RuntimeError as err:
                    if str(err) != "SAP_BUSY_OR_DIALOG":
                        raise
                else:
                    if str(info.Transaction).upper() == transaction:
                        return info
            elif not (windows == 2 and actual_windows == 1):
                raise RuntimeError("FI_READ_UNEXPECTED_SAP_DIALOG")
        remaining = finish - clock()
        if remaining > 0:
            pause(min(poll_interval, remaining))
    raise RuntimeError("FI_READ_SAP_NOT_READY")


def wait_for_grid(sap, transaction, windows, control_id, deadline, *,
                  step_timeout=8.0, clock=monotonic, pause=sleep):
    """Do not touch the grid until the expected SAP screen and its control exist."""
    finish=min(deadline,clock()+step_timeout)
    while clock()<finish:
        wait_until_ready(sap,transaction,windows,finish,step_timeout=step_timeout,
                         clock=clock,pause=pause)
        if not sap.s.Busy:
            grid=sap.s.FindById(control_id,False)
            if grid is not None:
                if str(grid.SubType)!="GridView":
                    raise RuntimeError("FI_READ_UNEXPECTED_GRID")
                return grid
        remaining=finish-clock()
        if remaining>0:
            pause(min(0.15,remaining))
    raise RuntimeError("FI_READ_GRID_NOT_READY")
