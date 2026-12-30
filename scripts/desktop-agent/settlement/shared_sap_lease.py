"""One pre-claim SAP reservation for HPP/TB using the tested Settlement selector.

Stdout is a bounded JSON handshake followed by a release status. The broker
never claims a job and never receives job data. Optional existing Stay Online
mode only opens the verified read-only FBL3N selection and returns home.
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
from settlement_koc4_parallel import acquire_settlement_session, close_owned_session, sessions, error_code, ready, wait_idle, HOME_TRANSACTIONS, need

SESSION_ID = re.compile(r"^/app/con\[\d+\]/ses\[\d+\]$")

def stay_enabled(root):
    return (root.is_absolute() and root.is_dir()
            and not (root/"stay-online.off").exists()
            and not (root/"pause-agent.flag").exists())

def pulse_primary(primary, preference_root):
    """Existing Stay Online action, on the already reserved executor only.

    FBL3N is opened to selection, never executed. No field changes or save,
    and a non-home user window is never navigated. No generic SAP command.
    """
    need(stay_enabled(preference_root),"SAP_STAY_DISABLED")
    wait_idle(primary,"STAY_HOME")
    ready(primary,True)
    command=primary.FindById("wnd[0]/tbar[0]/okcd",False)
    need(command is not None and not str(command.Text).strip(),"SAP_COMMAND_FIELD_IN_USE")
    # The owner explicitly enabled the feature. Recheck just before action.
    need(stay_enabled(preference_root),"SAP_STAY_DISABLED")
    primary.StartTransaction("FBL3N")
    wait_idle(primary,"STAY_FBL3N")
    ready(primary)
    need(str(primary.Info.Transaction).upper()=="FBL3N","SAP_STAY_FBL3N_UNVERIFIED")
    # Selection screen IDs are already used by the approved FBL3N TB extractor.
    need(primary.FindById("wnd[0]/usr/ctxtSD_SAKNR-LOW",False) is not None and
         primary.FindById("wnd[0]/usr/ctxtSD_BUKRS-LOW",False) is not None,"SAP_STAY_SELECTION_UNVERIFIED")
    command=primary.FindById("wnd[0]/tbar[0]/okcd",False)
    need(command is not None and not str(command.Text).strip(),"SAP_COMMAND_FIELD_IN_USE")
    # Return the executor we opened, even if the user toggles OFF during
    # the pulse. Do not execute the report, accept popups or save.
    primary.EndTransaction()
    wait_idle(primary,"STAY_RETURN")
    ready(primary,True)

def serve(profile, *, source=sys.stdin, output=sys.stdout, acquire=acquire_settlement_session,
          close=close_owned_session, inventory=sessions, pulse_root=None, pulse=pulse_primary):
    acquired = None
    try:
        if pulse_root is not None and not stay_enabled(pulse_root):
            print('{"state":"SAP_SESSION_UNAVAILABLE","reason":"SAP_STAY_DISABLED"}',file=output,flush=True)
            return 75
        acquired = acquire(profile, wait_seconds=0, creation_timeout=25, shared_wait=True)
        _, connection, primary, owned = acquired
        sid = str(primary.Id)
        if not SESSION_ID.fullmatch(sid) or sid not in inventory(connection):
            raise RuntimeError("INVALID_SESSION_ID")
        if pulse_root is not None:
            try:
                pulse(primary,pulse_root)
                print('{"state":"SAP_STAY_OK"}',file=output,flush=True)
                return 0
            except Exception as exc:
                print(json.dumps({"state":"SAP_STAY_WAIT","reason":error_code(exc)},separators=(",",":")),file=output,flush=True)
                return 75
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
    parser.add_argument("--stay-online-root",type=pathlib.Path)
    args=parser.parse_args()
    if args.stay_online_root is not None and not args.stay_online_root.is_absolute():
        return 75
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
        return serve(args.profile,pulse_root=args.stay_online_root)
    finally:
        if owned:
            win32event.ReleaseMutex(lock)
        win32api.CloseHandle(lock)

if __name__ == "__main__":
    raise SystemExit(main())
