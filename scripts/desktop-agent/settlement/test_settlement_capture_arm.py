from datetime import datetime, timezone, timedelta
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from uuid import uuid4

from settlement_capture_arm import arm_for_scope, claim_capture

BASE=datetime(2026,9,1,5,0,tzinfo=timezone.utc)
SCOPE={"company":"2000","year":2026,"period":9,"mode":"ACTUAL_RUN"}
MANIFEST=hashlib.sha256(json.dumps({"scope":SCOPE,"orders":[123,456]},sort_keys=True,separators=(",",":")).encode()).hexdigest()


def clock(minutes):
    return BASE+timedelta(minutes=minutes)


def arm():
    return {"id":str(uuid4()),"company":"2000","year":2026,"period":9,
            "fromUtc":"2026-09-01T05:00:00Z","untilUtc":"2026-09-01T05:30:00Z"}


def write_at(path,value,epoch):
    path.write_text(json.dumps(value),encoding="utf-8")
    os.utime(path,(epoch.timestamp(),epoch.timestamp()))


def job(root):
    job_id=str(uuid4())
    work=root/job_id
    work.mkdir()
    write_at(work/"posting-ready.json",{"id":job_id,"manifest":MANIFEST,"orderCount":2},clock(2))
    write_at(work/"posting-permit.json",{"id":job_id,"manifest":MANIFEST,"authorized":True},clock(3))
    write_at(work/"actual-attempt.private.json",{"job":job_id,"manifest":MANIFEST,"orders":2},clock(4))
    write_at(work/"result.json",{**SCOPE,"status":"ACTUAL_COMPLETED","orders":2},clock(5))
    write_at(work/"fi-scope.private.json",{"jobId":job_id,"manifest":MANIFEST,"company":"2000","year":2026,"period":9,"orderIds":["123","456"]},clock(5))
    return work


class CaptureArmTests(unittest.TestCase):
    def test_one_shot_survives_different_job_and_reloaded_config(self):
        with TemporaryDirectory() as tmp:
            one,two=job(Path(tmp)),job(Path(tmp))
            policy=arm()
            self.assertTrue(claim_capture(one,policy,one.name,MANIFEST,clock(6)))
            self.assertFalse(claim_capture(two,json.loads(json.dumps(policy)),two.name,MANIFEST,clock(7)))
            self.assertFalse((one/"ko8g-current-detail.private.json").exists())
            self.assertTrue(claim_capture(two,arm(),two.name,MANIFEST,clock(7)))

    def test_race_has_one_claim_winner(self):
        with TemporaryDirectory() as tmp:
            one,two=job(Path(tmp)),job(Path(tmp))
            policy=arm()
            with ThreadPoolExecutor(2) as pool:
                out=list(pool.map(lambda work:claim_capture(work,policy,work.name,MANIFEST,clock(6)),[one,two]))
            self.assertEqual(sum(out),1)

    def test_scope_clock_and_format_are_exact(self):
        policy=arm()
        self.assertIsNone(arm_for_scope(policy,{**SCOPE,"period":10},clock(6)))
        self.assertIsNone(arm_for_scope(policy,{**SCOPE,"mode":"TEST_RUN"},clock(6)))
        self.assertIsNone(arm_for_scope(policy,SCOPE,clock(-1)))
        self.assertIsNone(arm_for_scope(policy,SCOPE,clock(30)))
        self.assertIsNone(arm_for_scope({**policy,"untilUtc":"2026-09-01T07:00:01Z"},SCOPE,clock(6)))
        self.assertIsNone(arm_for_scope({**policy,"fromUtc":"2026-09-01T05:00:00+00:00"},SCOPE,clock(6)))

    def test_terminal_permit_and_manifest_binding(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            for filename,data in (
                ("result.json",{**SCOPE,"status":"ACTUAL_UNVERIFIED","orders":2}),
                ("fi-scope.private.json",{"orderIds":["123","999"]}),
                ("posting-permit.json",{"authorized":1}),
            ):
                work=job(root)
                write_at(work/filename,data,clock(5))
                self.assertFalse(claim_capture(work,arm(),work.name,MANIFEST,clock(6)))
            work=job(root)
            self.assertFalse(claim_capture(work,arm(),work.name,"f"*64,clock(6)))
            write_at(work/"posting-permit.json",{"id":work.name,"manifest":MANIFEST,"authorized":True},clock(-1))
            self.assertFalse(claim_capture(work,arm(),work.name,MANIFEST,clock(6)))
            self.assertFalse((root/".ko8g-detail-claims").exists())


if __name__=="__main__":
    unittest.main()
