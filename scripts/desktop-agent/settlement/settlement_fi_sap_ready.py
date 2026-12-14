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
