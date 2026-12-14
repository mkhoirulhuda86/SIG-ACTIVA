"""Local single-use authorization for an opt-in structural KO8G diagnostic."""
from datetime import datetime, timezone
import hashlib
import json
import os
import re
import uuid
from pathlib import Path

_ARM_KEYS = {"id","company","year","period","fromUtc","untilUtc"}


def _utc(value):
    if not isinstance(value,str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z",value):
        raise ValueError("CAPTURE_ARM_INVALID_UTC")
    return datetime.strptime(value,"%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def _uuid(value):
    return isinstance(value,str) and re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",value) and int(uuid.UUID(value))>0


def arm_for_scope(arm, scope, now=None):
    """Only an explicit, small diagnostic interval for one exact business scope."""
    try:
        if not isinstance(arm,dict) or set(arm)!=_ARM_KEYS or not _uuid(arm["id"]):
            return None
        if (arm["company"]!="2000" or type(arm["year"]) is not int or not 2000<=arm["year"]<=2099
                or type(arm["period"]) is not int or not 1<=arm["period"]<=12):
            return None
        if any(arm[k]!=scope.get(k) for k in ("company","year","period")) or scope.get("mode")!="ACTUAL_RUN":
            return None
        start,end=_utc(arm["fromUtc"]),_utc(arm["untilUtc"])
        now=now if now is not None else datetime.now(timezone.utc)
        if not (0<(end-start).total_seconds()<=7200 and start<=now<end):
            return None
        return dict(arm)
    except (KeyError,TypeError,ValueError):
        return None


def _local(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size>256*1024:
        raise ValueError("CAPTURE_INPUT_NOT_LOCAL")
    return json.loads(path.read_text(encoding="utf-8"))


def claim_capture(work, arm, job_id, manifest, now=None):
    """Verify terminal result and exact posting proof, then persistently consume the arm.

    Filesystem O_EXCL makes one UUID winner even under concurrent processes.
    Never remove a claim after errors: a new opt-in is required for another job.
    """
    try:
        if (not isinstance(work,Path) or not work.is_absolute() or work.name!=job_id
                or work.is_symlink() or not work.is_dir() or work.parent.is_symlink()
                or not _uuid(job_id) or not isinstance(manifest,str)
                or not re.fullmatch(r"[a-f0-9]{64}",manifest)):
            return False
        terminal_path=work/"result.json"
        attempt_path=work/"actual-attempt.private.json"
        permit_path=work/"posting-permit.json"
        terminal=_local(terminal_path)
        validated=arm_for_scope(arm,terminal,now)
        if not validated or terminal.get("status") not in ("ACTUAL_COMPLETED","ACTUAL_EXCEPTION"):
            return False
        attempt,permit,ready,fi=(_local(path) for path in (
            attempt_path,permit_path,work/"posting-ready.json",work/"fi-scope.private.json"))
        orders=fi["orderIds"]
        if (not isinstance(orders,list) or not orders or not all(isinstance(order,str) and
            re.fullmatch(r"[0-9]{1,12}",order) and int(order)>0 for order in orders)
            or len({int(order) for order in orders})!=len(orders)):
            return False
        scope={k:terminal[k] for k in ("mode","company","year","period")}
        canonical=hashlib.sha256(json.dumps({"scope":scope,"orders":sorted(map(int,orders))},
                                            separators=(",",":"),sort_keys=True).encode()).hexdigest()
        if (canonical!=manifest or fi.get("jobId")!=job_id or fi.get("manifest")!=manifest
                or any(fi.get(k)!=scope[k] for k in ("company","year","period"))
                or type(terminal.get("orders")) is not int or terminal["orders"]!=len(orders)
                or attempt!={"job":job_id,"manifest":manifest,"orders":len(orders)}
                or ready!={"id":job_id,"manifest":manifest,"orderCount":len(orders)}
                or permit!={"id":job_id,"manifest":manifest,"authorized":True}
                or permit["authorized"] is not True):
            return False
        start,end=_utc(arm["fromUtc"]),_utc(arm["untilUtc"])
        stamps=[datetime.fromtimestamp(path.stat().st_mtime,timezone.utc) for path in (
            permit_path,attempt_path,terminal_path)]
        now=now if now is not None else datetime.now(timezone.utc)
        if not start<=stamps[0]<=stamps[1]<=stamps[2]<=now<end:
            return False
        claims=work.parent/".ko8g-detail-claims"
        claims.mkdir(mode=0o700,exist_ok=True)
        if claims.is_symlink() or not claims.is_dir():
            return False
        flags=os.O_CREAT|os.O_EXCL|os.O_WRONLY|getattr(os,"O_NOFOLLOW",0)
        path=claims/(arm["id"]+".used")
        fd=os.open(path,flags,0o600)
        with os.fdopen(fd,"w",encoding="utf-8") as handle:
            # This is a private claim audit, not part of sanitized capture output.
            json.dump({"arm":validated,"jobId":job_id,"manifest":manifest},handle)
            handle.flush()
            os.fsync(handle.fileno())
        return True
    except (OSError,KeyError,TypeError,ValueError,AttributeError):
        return False
