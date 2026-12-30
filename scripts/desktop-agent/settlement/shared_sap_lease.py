"""One pre-claim SAP reservation for HPP/TB using the tested Settlement selector.

Stdout is a bounded JSON handshake followed by a release status. The broker
never navigates a report, never claims a job, and never receives job data.
Its owner keeps the DesktopAgent worker mutex until the child work is drained.
"""
from __future__ import annotations
import argparse
import json
import pathlib
import re
import sys

# -I excludes the script directory. Only the signed sibling module is imported.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from settlement_koc4_parallel import acquire_settlement_session, close_owned_session, sessions, error_code

SESSION_ID = re.compile(r"^/app/con\[\d+\]/ses\[\d+\]$")

def serve(profile, *, source=sys.stdin, output=sys.stdout, acquire=acquire_settlement_session,
          close=close_owned_session, inventory=sessions):
    acquired = None
    try:
        acquired = acquire(profile, wait_seconds=0, creation_timeout=25, shared_wait=True)
        _, connection, primary, owned = acquired
        sid = str(primary.Id)
        if not SESSION_ID.fullmatch(sid) or sid not in inventory(connection):
            raise RuntimeError("INVALID_SESSION_ID")
        print(json.dumps({"state":"SAP_SESSION_READY","sessionId":sid}, separators=(",",":")),
              file=output, flush=True)
        # EOF is the sole release signal. No arbitrary command or job from IPC.
        source.read(1)
        return 0
    except Exception as exc:
        if acquired is None:
            # A creation timeout or ambiguous inventory is not proof that
            # no new session was opened. Block the queue for review.
            uncertain = str(exc) in {
                "SAP_NEW_SESSION_AMBIGUOUS", "SAP_NEW_SESSION_NOT_CREATED",
                "CONCURRENT_SESSION_CHANGE", "NEW_SESSION_NOT_HOME",
                "KOC4_BUSY_NEW_PRIMARY",
            }
            # Fixed code only; no raw COM exceptions or SAP values.
            state="SAP_SESSION_CLEANUP_PENDING" if uncertain else "SAP_SESSION_UNAVAILABLE"
            print(json.dumps({"state":state,"reason":error_code(exc)},separators=(",",":")), file=output, flush=True)
        return 75
    finally:
        if acquired is not None:
            _, connection, primary, owned = acquired
            released = not owned or close(connection, primary, home_only=True)
            print('{"state":"SAP_SESSION_RELEASED"}' if released else
                  '{"state":"SAP_SESSION_CLEANUP_PENDING"}', file=output, flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--profile",required=True,type=pathlib.Path)
    args=parser.parse_args()
    if not args.profile.is_absolute() or not args.profile.is_file():
        return 75
    # Survives abrupt parent termination; another worker can detect that a
    # previous broker still owns the SAP reservation, independently of Busy.
    import win32event
    import win32api
    lock = win32event.CreateMutex(None, False, r"Local\SIGActiva-SAP-SessionReservation")
    owned = False
    try:
        result = win32event.WaitForSingleObject(lock, 0)
        if result not in (0, 0x80):
            print('{"state":"SAP_SESSION_UNAVAILABLE"}', flush=True)
            return 75
        owned = True
        return serve(args.profile)
    finally:
        if owned:
            win32event.ReleaseMutex(lock)
        win32api.CloseHandle(lock)

if __name__ == "__main__":
    raise SystemExit(main())
