"""Hard deadline for a supplemental read-only worker, never the settlement runner."""
import json
import subprocess
import sys
from pathlib import Path


def collect_from_worker(worker_path, request_path, *, timeout_seconds=45):
    entry = Path(worker_path)
    request = Path(request_path)
    if not entry.is_absolute() or not request.is_absolute() or not 1 <= timeout_seconds <= 90:
        raise ValueError("FI_READ_WORKER_ARGUMENTS")
    try:
        completed = subprocess.run(
            [sys.executable, "-B", "-u", str(entry), "--fi-read-request", str(request)],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            encoding="utf-8", errors="strict", check=False, timeout=timeout_seconds,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except subprocess.TimeoutExpired:
        # subprocess.run kills and reaps only this exact child before raising.
        return {"state": "UNVERIFIED", "reason": "SAP_READ_TIMEOUT"}
    except (OSError, UnicodeError):
        return {"state": "UNVERIFIED", "reason": "SAP_READ_UNAVAILABLE"}
    if completed.returncode != 0:
        return {"state": "UNVERIFIED", "reason": "SAP_READ_FAILED"}
    try:
        result = json.loads(completed.stdout)
    except ValueError:
        return {"state": "UNVERIFIED", "reason": "SAP_READ_INVALID_RESULT"}
    if not isinstance(result, dict) or not isinstance(result.get("rows"), list):
        return {"state": "UNVERIFIED", "reason": "SAP_READ_INVALID_RESULT"}
    return {"state": "READ", "evidence": {"rows": result["rows"]}}
