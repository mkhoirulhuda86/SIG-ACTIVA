import pathlib
import tempfile
import unittest

from ckm3n_parallel import price, read_queue
import ckm3n_parallel as hpp
import json
import os
import queue
from types import SimpleNamespace
from unittest import mock


class QueueTests(unittest.TestCase):
    def test_material_in_different_plants_is_not_a_duplicate(self):
        with tempfile.TemporaryDirectory() as scratch:
            d = pathlib.Path(scratch).resolve()
            batch = d / "CKM3N_LIST.tsv"
            batch.write_text(
                "".join(f"M001\t{p}\t{d / f'CKM3N_{p}_M001.tsv'}\n" for p in ("7301", "7302")),
                encoding="utf-16",
            )
            _, items = read_queue(batch)
            self.assertEqual([(m, p) for m, p, _ in items], [("M001", "7301"), ("M001", "7302")])
            batch.write_text(batch.read_text(encoding="utf-16") * 2, encoding="utf-16")
            with self.assertRaisesRegex(RuntimeError, "HPP_BATCH_DUPLICATE"):
                read_queue(batch)

    def test_existing_or_external_output_is_rejected(self):
        with tempfile.TemporaryDirectory() as scratch:
            d = pathlib.Path(scratch).resolve()
            batch = d / "CKM3N_LIST.tsv"
            target = d / "CKM3N_7301_M001.tsv"
            target.touch()
            batch.write_text(f"M001\t7301\t{target}\n", encoding="utf-16")
            with self.assertRaisesRegex(RuntimeError, "HPP_BATCH_TARGET"):
                read_queue(batch)
            batch.write_text(f"M001\t7301\t{d.parent / target.name}\n", encoding="utf-16")
            with self.assertRaisesRegex(RuntimeError, "HPP_BATCH_TARGET"):
                read_queue(batch)

    def test_missing_duplicate_or_non_idr_ending_is_rejected(self):
        with tempfile.TemporaryDirectory() as scratch:
            f = pathlib.Path(scratch) / "result.tsv"
            head = "Category\tPrice\tCurrency\n"
            valid = "Ending Inventory\t12.300,40\tIDR\n"
            for rows in ("", valid * 2, valid.replace("IDR", "USD")):
                f.write_text(head + rows, encoding="utf-16")
                with self.assertRaisesRegex(RuntimeError, "ENDING_INVENTORY_MISSING"):
                    price(f)
            f.write_text(head + valid, encoding="utf-16")
            self.assertEqual(price(f), ("12.300,40", "IDR"))


class Collection:
    def __init__(self, values):
        self.values = values

    @property
    def Count(self):
        return len(self.values)

    def Item(self, i):
        return self.values[i]


PROFILE = {"system": "TST", "client": "100", "sapUser": "FIXTURE"}
PRIMARY = "/app/con[0]/ses[2]"
AUX = "/app/con[0]/ses[3]"


class Session:
    def __init__(self, sid, tx="SMEN", profile=PROFILE, busy=False, modal=False):
        self.Id = sid
        self.Info = SimpleNamespace(SystemName=profile["system"], Client=profile["client"],
                                    User=profile["sapUser"], Transaction=tx)
        self.Busy = busy
        self.Children = SimpleNamespace(Count=2 if modal else 1)
        self.command = SimpleNamespace(Text="")
        self.create_count = 0
        self.connection = None

    def FindById(self, path, _strict=False):
        return self.command if path.endswith("/okcd") else None

    def CreateSession(self):
        self.create_count += 1
        if self.connection.refuse:
            raise RuntimeError("fixture capacity")
        candidate = Session(AUX)
        candidate.connection = self.connection
        self.connection.Sessions.values.append(candidate)


class Connection:
    def __init__(self, cid, sessions, refuse=False):
        self.Id = cid
        self.Sessions = Collection(sessions)
        self.refuse = refuse
        self.closed = []
        for session in sessions:
            session.connection = self

    def CloseSession(self, sid):
        self.closed.append(sid)
        self.Sessions.values[:] = [s for s in self.Sessions.values if s.Id != sid]


def fixture(refuse=False):
    manual = Session("/app/con[0]/ses[0]", "FBL3N")
    other = Session("/app/con[0]/ses[1]", "FB03")
    primary = Session(PRIMARY)
    conn = Connection("/app/con[0]", [manual, other, primary], refuse)
    second = Session("/app/con[1]/ses[0]", "FBL5N")
    second_conn = Connection("/app/con[1]", [second])
    app = SimpleNamespace(Connections=Collection([conn, second_conn]))
    return app, conn, primary, manual


class FakeWorker:
    def __init__(self, root, sid, jobs, bad=False):
        self.root = root
        self.sid = sid
        self.jobs = jobs
        self.bad = bad
        self.messages = queue.Queue()
        self.messages.put("BENCH_READY\n")
        self.stdout = self
        self.stdin = self
        self.closed = False

    def write(self, data):
        material, plant, target = data.strip().split("\t")
        self.jobs.append((self.sid, material, plant))
        value = "USD" if self.bad else "IDR"
        (self.root / target).write_text("Category\tPrice\tCurrency\n"
                                       f"Ending Inventory\t12.300,40\t{value}\n", encoding="utf-16")
        self.messages.put("BENCH_DONE\n")

    def readline(self):
        return self.messages.get(timeout=5)

    def flush(self):
        pass

    def close(self):
        self.closed = True

    def wait(self, timeout=5):
        assert self.closed
        return 0

    def poll(self):
        return 0 if self.closed else None

    def terminate(self):
        self.closed = True


class SessionContractTests(unittest.TestCase):
    def test_exact_reserved_primary_with_other_transactions(self):
        app, conn, primary, manual = fixture()
        selected, session = hpp.verify_primary(app, PRIMARY, PROFILE)
        self.assertIs(selected, conn)
        self.assertIs(session, primary)
        self.assertEqual(manual.Info.Transaction, "FBL3N")
        for wrong in ("", "/app/con[0]/ses[9]", manual.Id):
            with self.assertRaises(hpp.SessionUnavailable):
                hpp.verify_primary(app, wrong, PROFILE)

    def test_busy_modal_profile_command_and_other_transaction_fail(self):
        app, _, primary, _ = fixture()
        for change, reset in (
            (lambda: setattr(primary, "Busy", True), lambda: setattr(primary, "Busy", False)),
            (lambda: setattr(primary.Children, "Count", 2), lambda: setattr(primary.Children, "Count", 1)),
            (lambda: setattr(primary.Info, "User", "OTHER"), lambda: setattr(primary.Info, "User", PROFILE["sapUser"])),
            (lambda: setattr(primary.command, "Text", "FBL3N"), lambda: setattr(primary.command, "Text", "")),
            (lambda: setattr(primary.Info, "Transaction", "FBL3N"), lambda: setattr(primary.Info, "Transaction", "SMEN")),
        ):
            change()
            with self.assertRaises(hpp.SessionUnavailable):
                hpp.verify_primary(app, PRIMARY, PROFILE)
            reset()
        self.assertIs(hpp.verify_primary(app, PRIMARY, PROFILE)[1], primary)

    def test_duplicate_identity_is_rejected(self):
        app, conn, _, _ = fixture()
        conn.Sessions.values.append(Session(PRIMARY))
        with self.assertRaises(hpp.SessionUnavailable):
            hpp.verify_primary(app, PRIMARY, PROFILE)

    def test_capacity_refusal_is_verified_before_serial_fallback(self):
        app, conn, primary, _ = fixture(refuse=True)
        before = set(hpp.inventory(app))
        with self.assertRaises(hpp.CapacityRefused):
            hpp.create_auxiliary(app, conn, primary, PRIMARY, PROFILE, timeout=.01)
        self.assertEqual(before, set(hpp.inventory(app)))
        self.assertEqual(conn.closed, [])
        self.assertEqual(primary.create_count, 1)

    def test_create_and_close_only_own_auxiliary(self):
        app, conn, primary, manual = fixture()
        before = set(hpp.inventory(app))
        owned = hpp.create_auxiliary(app, conn, primary, PRIMARY, PROFILE, timeout=.5)
        sid, _ = owned
        self.assertEqual(sid, AUX)
        self.assertEqual(set(hpp.inventory(app)), before | {AUX})
        self.assertTrue(hpp.close_auxiliary(app, conn, owned, PROFILE))
        self.assertEqual(set(hpp.inventory(app)), before)
        self.assertEqual(conn.closed, [AUX])
        self.assertEqual(manual.Info.Transaction, "FBL3N")

    def test_preflight_is_the_only_defer_path(self):
        app, _, primary, _ = fixture()
        with tempfile.TemporaryDirectory() as scratch:
            p = pathlib.Path(scratch) / "profile.json"
            p.write_text(json.dumps(PROFILE), encoding="utf-8")
            with mock.patch.object(hpp, "acquire_app", return_value=app), mock.patch.dict(
                    os.environ, {"SIG_ACTIVA_SAP_SESSION_ID": PRIMARY}):
                self.assertEqual(hpp.main(["script", "--check-primary", str(p)]), 0)
                primary.Busy = True
                self.assertEqual(hpp.main(["script", "--check-primary", str(p)]), 75)

    def run_fake_pool(self, refusal=False, bad=False):
        app, conn, primary, manual = fixture(refuse=refusal)
        primary.Info.Transaction = "COOIS"
        before = set(hpp.inventory(app))
        jobs = []
        workers = []
        def make(root, sid, *_):
            w = FakeWorker(root, sid, jobs, bad=bad)
            workers.append(w)
            return w
        def create(*args):
            return hpp.create_auxiliary(*args, timeout=.01 if refusal else .5)
        with tempfile.TemporaryDirectory() as scratch:
            root = pathlib.Path(scratch)
            work = [(f"M{i:03}", "7301", root / f"CKM3N_7301_M{i:03}.tsv") for i in range(7)]
            if bad:
                with self.assertRaisesRegex(RuntimeError, "ENDING_INVENTORY_MISSING"):
                    hpp.run_pool(app, PRIMARY, PROFILE, root, work, 11, 2026,
                                 worker_factory=make, create=create)
            else:
                result = hpp.run_pool(app, PRIMARY, PROFILE, root, work, 11, 2026,
                                      worker_factory=make, create=create)
                self.assertEqual(len(result), len(work))
                self.assertEqual(len(jobs), len(work))
                self.assertEqual(len({(m, p) for _, m, p in jobs}), len(work))
        self.assertEqual(set(hpp.inventory(app)), before)
        self.assertEqual(conn.closed, [] if refusal else [AUX])
        self.assertEqual(manual.Info.Transaction, "FBL3N")
        self.assertEqual(len(workers), 1 if refusal else 2)
        self.assertTrue(all(w.closed for w in workers))

    def test_parallel_primary_plus_one_auxiliary_unique_dispatch(self):
        self.run_fake_pool()

    def test_full_capacity_falls_back_to_primary_only(self):
        self.run_fake_pool(refusal=True)

    def test_invalid_price_fails_and_owned_auxiliary_closes(self):
        self.run_fake_pool(bad=True)


if __name__ == "__main__":
    unittest.main()
