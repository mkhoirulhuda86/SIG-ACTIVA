"""Read-only CKM3N pool: a leased primary plus at most one job-owned auxiliary."""
import concurrent.futures as cf
import csv
import json
import os
import pathlib
import re
import subprocess
import sys
import time

SESSION_RE = r"/app/con\[[0-9]+\]/ses\[[0-9]+\]"
HOME = ("SMEN", "SESSION_MANAGER")
PROFILE_KEYS = ("system", "client", "sapUser")
TX = (*HOME, "COOIS", "CKM3N")


def need(ok, code):
    if not ok:
        raise RuntimeError(code)


class SessionUnavailable(RuntimeError):
    """A pre-extraction readiness failure that can safely defer the queue."""


class CapacityRefused(RuntimeError):
    """CreateSession rejected with verified unchanged inventory and idle source."""


def read_profile(path):
    p = json.loads(pathlib.Path(path).read_text(encoding="utf-8-sig"))
    need(isinstance(p, dict) and all(isinstance(p.get(k), str) and p[k].strip() for k in PROFILE_KEYS),
         "HPP_PROFILE_INVALID")
    need(re.fullmatch(r"[A-Za-z0-9]{3}", p["system"]) and re.fullmatch(r"[0-9]{3}", p["client"]),
         "HPP_PROFILE_INVALID")
    need("\n" not in p["sapUser"] and "\r" not in p["sapUser"] and len(p["sapUser"]) <= 64,
         "HPP_PROFILE_INVALID")
    return p


def acquire_app():
    import win32com.client
    return win32com.client.GetObject("SAPGUI").GetScriptingEngine


def items(collection):
    return [collection.Item(i) for i in range(collection.Count)]


def inventory(app):
    found = {}
    for c in items(app.Connections):
        for s in items(c.Sessions):
            sid = str(s.Id)
            need(re.fullmatch(SESSION_RE, sid) and sid not in found, "SAP_SESSION_AMBIGUOUS")
            found[sid] = (c, s)
    return found


def matched(s, profile):
    i = s.Info
    return (str(i.SystemName).upper(), str(i.Client), str(i.User).upper()) == (
        profile["system"].upper(), profile["client"], profile["sapUser"].upper())


def check_idle(s, sid, profile, allowed):
    need(str(s.Id) == sid and not s.Busy and s.Children.Count == 1 and matched(s, profile)
         and str(s.Info.Transaction).upper() in allowed, "SAP_PRIMARY_NOT_READY")
    command = s.FindById("wnd[0]/tbar[0]/okcd", False)
    need(command is not None and not str(command.Text).strip(), "SAP_COMMAND_FIELD_IN_USE")


def verify_primary(app, primary, profile, allowed=HOME):
    try:
        need(re.fullmatch(SESSION_RE, primary), "SAP_SESSION_ID_INVALID")
        current = inventory(app)
        need(primary in current, "SAP_PRIMARY_NOT_FOUND")
        c, s = current[primary]
        check_idle(s, primary, profile, allowed)
        return c, s
    except Exception as exc:
        raise SessionUnavailable("SAP_PRIMARY_NOT_READY") from exc


def wait_idle(s, sid, profile, allowed, timeout=12):
    until = time.monotonic() + timeout
    while s.Busy:
        need(time.monotonic() < until, "SAP_READY_TIMEOUT")
        time.sleep(.15)
    check_idle(s, sid, profile, allowed)


def create_auxiliary(app, con, seed, primary, profile, timeout=12):
    """Only an unambiguous new session on the leased primary connection is owned."""
    before = set(inventory(app))
    check_idle(seed, primary, profile, ("COOIS", *HOME))
    need(before == set(inventory(app)), "SAP_CONCURRENT_SESSION_CHANGE")
    rejected = False
    try:
        seed.CreateSession()
    except Exception:
        rejected = True
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        current = inventory(app)
        new = set(current) - before
        need(before <= set(current), "SAP_CONCURRENT_SESSION_CHANGE")
        if new:
            need(not rejected and len(new) == 1, "SAP_NEW_SESSION_AMBIGUOUS")
            sid = next(iter(new))
            connection, aux = current[sid]
            need(str(connection.Id) == str(con.Id), "SAP_NEW_SESSION_AMBIGUOUS")
            # The unique ID is now job-owned, whether or not its home state proves usable.
            try:
                wait_idle(aux, sid, profile, HOME)
            except Exception as exc:
                if not close_auxiliary(app, con, (sid, aux), profile):
                    raise RuntimeError("HPP_AUX_CLEANUP_PENDING") from exc
                raise
            return sid, aux
        time.sleep(.15)
    if rejected:
        need(set(inventory(app)) == before, "SAP_CONCURRENT_SESSION_CHANGE")
        check_idle(seed, primary, profile, ("COOIS", *HOME))
        raise CapacityRefused("SAP_CREATE_SESSION_REJECTED")
    raise RuntimeError("SAP_CREATE_SESSION_TIMEOUT")


def close_auxiliary(app, con, owned, profile):
    """Caller passes the newly observed ID and original COM object. Never close primary."""
    sid, original = owned
    try:
        current = inventory(app)
        if sid not in current:
            return True
        connection, s = current[sid]
        need(str(connection.Id) == str(con.Id), "SAP_CLOSE_UNVERIFIED")
        # Validate originally captured COM object as well as current inventory.
        check_idle(original, sid, profile, (*HOME, "CKM3N"))
        check_idle(s, sid, profile, (*HOME, "CKM3N"))
        con.CloseSession(sid)
        until = time.monotonic() + 5
        while sid in inventory(app) and time.monotonic() < until:
            time.sleep(.15)
        return sid not in inventory(app)
    except Exception:
        return False


def read_queue(batch):
    batch = pathlib.Path(batch).resolve(strict=True)
    root = batch.parent
    need(batch.name == 'CKM3N_LIST.tsv' and 0 < batch.stat().st_size <= 2_000_000, 'HPP_BATCH_SCOPE')
    entries = []
    pairs, targets = set(), set()
    for line in batch.read_text(encoding='utf-16').splitlines():
        cols = line.split('\t')
        need(len(cols) == 3, 'HPP_BATCH_COLUMNS')
        material, plant, raw = cols
        need(re.fullmatch(r'[A-Za-z0-9_-]{1,40}', material) and re.fullmatch(r'7[0-9]{3}', plant), 'HPP_BATCH_KEY')
        target = pathlib.Path(raw)
        expected = root / f'CKM3N_{plant}_{material}.tsv'
        need(target.is_absolute() and target == expected and not target.exists() and not target.is_symlink(), 'HPP_BATCH_TARGET')
        for suffix in ('.view.log','.columns.log'):
            side = pathlib.Path(str(target)+suffix)
            need(not side.exists() and not side.is_symlink(), 'HPP_BATCH_TARGET')
        key = (material.upper(), plant)
        need(key not in pairs and target not in targets, 'HPP_BATCH_DUPLICATE')
        pairs.add(key)
        targets.add(target)
        entries.append((material, plant, target))
    need(0 < len(entries) <= 1000, 'HPP_BATCH_COUNT')
    return root, entries

def price(f):
 with f.open(encoding='utf-16',newline='') as stream:
  data=list(csv.DictReader(stream,delimiter='\t'))
 end=[r for r in data if r['Category'].strip().casefold()=='ending inventory']
 need(len(end)==1 and end[0]['Currency'].strip() == 'IDR','ENDING_INVENTORY_MISSING')
 raw=end[0]['Price'].strip().replace(' ','').replace('\xa0','')
 need(re.fullmatch(r'[0-9.,\-]+',raw),'PRICE_INVALID')
 # Both reads use the same SAP locale; compare the exact displayed numeric string and currency.
 return (raw,end[0]['Currency'].strip().upper())

def start_worker(root, sid, primary, period, year, profile):
    host = pathlib.Path(os.environ["SystemRoot"]) / "System32" / "cscript.exe"
    worker = pathlib.Path(__file__).resolve().with_name("CKM3N_Worker.vbs")
    env = os.environ.copy()
    env.update(SIG_HPP_WORKER_SESSION_ID=sid, SIG_HPP_SYSTEM=profile["system"],
               SIG_HPP_CLIENT=profile["client"], SIG_HPP_USER=profile["sapUser"],
               SIG_ACTIVA_SAP_SESSION_ID=primary)
    return subprocess.Popen([str(host), "//nologo", str(worker), "--bench-session",
                             sid, str(period), str(year)],
                            creationflags=subprocess.CREATE_NO_WINDOW, cwd=root, env=env,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            text=True, encoding="ascii", errors="replace", bufsize=1)


def stop_worker(w, timeout=8):
    if w.stdin and not w.stdin.closed:
        w.stdin.close()
    try:
        return w.wait(timeout=timeout) == 0
    except subprocess.TimeoutExpired:
        return False


def run_pool(app, primary, profile, root, queue, period, year, worker_factory=start_worker,
             create=create_auxiliary, close=close_auxiliary):
    con, seed = verify_primary(app, primary, profile, (*HOME, "COOIS"))
    owned_aux = None
    workers = {}
    executor = cf.ThreadPoolExecutor(max_workers=2)
    active = {}
    output = {}
    error = None
    closed = False
    try:
        # COOIS runs serial on primary. CKM3N uses the very same leased session
        # plus at most one additional owned executor, not three windows.
        if len(queue) > 1:
            try:
                owned_aux = create(app, con, seed, primary, profile)
            except CapacityRefused:
                pass  # Verified refusal, unchanged inventory; serial is safe.
        aux_id = owned_aux[0] if owned_aux else None
        sids = [primary] + ([aux_id] if aux_id else [])
        ready = {}
        for sid in sids:
            workers[sid] = worker_factory(root, sid, primary, period, year, profile)
            ready[sid] = executor.submit(workers[sid].stdout.readline)
        for sid, result in ready.items():
            need(result.result(timeout=65).strip() == "BENCH_READY", "HPP_WORKER_START_FAILED")
        pending = iter(enumerate(queue))

        def dispatch(sid):
            job = next(pending, None)
            if job is None:
                return False
            idx, (material, plant, filename) = job
            w = workers[sid]
            w.stdin.write(f"{material}\t{plant}\t{filename.name}\n")
            w.stdin.flush()
            active[executor.submit(w.stdout.readline)] = (sid, idx, filename)
            return True

        for sid in sids:
            need(dispatch(sid), "HPP_BATCH_COUNT")
        deadline = time.monotonic() + 1050
        while active:
            done, _ = cf.wait(active, timeout=max(.1, min(10, deadline - time.monotonic())),
                              return_when=cf.FIRST_COMPLETED)
            need(done or time.monotonic() < deadline, "HPP_CKM3N_TIMEOUT")
            for future in done:
                sid, idx, target = active.pop(future)
                result = future.result().strip()
                code = result[13:] if re.fullmatch(r"BENCH_FAILED SAP_[A-Z0-9_:]+", result) else "CKM3N_CAPTURE_FAILED"
                need(result == "BENCH_DONE", code)
                need(idx not in output, "HPP_BATCH_DUPLICATE")
                output[idx] = price(target)
                if not dispatch(sid):
                    need(stop_worker(workers[sid]), "HPP_WORKER_EXIT_FAILED")
                    if sid == aux_id:
                        closed = close(app, con, owned_aux, profile)
                        need(closed, "HPP_AUX_CLEANUP_PENDING")
        need(len(output) == len(queue), "HPP_PARTIAL_RESULT")
    except Exception as exc:
        error = exc
    finally:
        # Stop local worker processes before inspecting/closing the owned
        # auxiliary. There is no attempt to close any pre-existing session.
        for worker in workers.values():
            try:
                if worker.stdin and not worker.stdin.closed:
                    worker.stdin.close()
            except (OSError, ValueError):
                pass
        until = time.monotonic() + 75
        while any(w.poll() is None for w in workers.values()) and time.monotonic() < until:
            time.sleep(.15)
        pending_workers = [w for w in workers.values() if w.poll() is None]
        for worker in pending_workers:
            try:
                worker.terminate()
                worker.wait(timeout=5)
            except Exception:
                try:
                    worker.kill()
                    worker.wait(timeout=5)
                except Exception:
                    pass
        executor.shutdown(wait=False)
        if pending_workers:
            error = error or RuntimeError("HPP_WORKER_EXIT_FAILED")
        if owned_aux and not closed:
            worker = workers.get(owned_aux[0])
            # Do not act on a session while its worker is still running.
            if worker is None or worker.poll() is not None:
                closed = close(app, con, owned_aux, profile)
            if not closed:
                error = RuntimeError("HPP_AUX_CLEANUP_PENDING")
    if error is not None:
        raise error
    verify_primary(app, primary, profile, TX)
    return output


def main(argv):
    if len(argv) == 3 and argv[1] == "--check-primary":
        profile = read_profile(argv[2])
        primary = os.environ.get("SIG_ACTIVA_SAP_SESSION_ID", "")
        # Only this pre-extraction entry may report a defer (75).
        try:
            verify_primary(acquire_app(), primary, profile)
        except Exception:
            print("SAP_PRIMARY_NOT_READY", file=sys.stderr)
            return 75
        return 0
    need(len(argv) == 5, "HPP_PARALLEL_ARGS")
    root, queue = read_queue(argv[1])
    period, year = int(argv[2]), int(argv[3])
    need(1 <= period <= 12 and 2000 <= year <= 2100, "HPP_PARALLEL_PERIOD")
    profile = read_profile(argv[4])
    primary = os.environ.get("SIG_ACTIVA_SAP_SESSION_ID", "")
    run_pool(acquire_app(), primary, profile, root, queue, period, year)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Exception as exc:
        code = str(exc)
        print(code if re.fullmatch(r"[A-Z0-9_:]+", code) else "HPP_PARALLEL_FAILED", file=sys.stderr)
        sys.exit(1)
