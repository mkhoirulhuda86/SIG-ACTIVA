import hashlib
from pathlib import Path
import tempfile
import unittest

from poll_trusted_ota_candidate import (
    COMPANIONS, GitHub, assert_current, poll, runner_variants, stage,
)

BASE='1'*40
HEAD='2'*40


class ReadApi:
    def __init__(self,status='ahead',paths=None):
        self.status=status
        self.paths=paths if paths is not None else [{'filename':'README.md'}]
    def get(self,path):
        if path=='/git/ref/heads/main':
            return {'ref':'refs/heads/main','object':{'sha':HEAD}}
        if path.startswith('/compare/'):
            return {'status':self.status,'merge_base_commit':{'sha':BASE},'files':self.paths}
        raise AssertionError(path)


class Tests(unittest.TestCase):
    def test_stale_rejected(self):
        self.assertEqual(assert_current(ReadApi(),BASE),HEAD)
        for name in ('filename','previous_filename'):
            with self.assertRaisesRegex(ValueError,'OTA_NEWER_MANAGED_CHANGE'):
                assert_current(ReadApi(paths=[{name:'scripts/desktop-agent/Run-DesktopAgent.ps1'}]),BASE)
        for api in (ReadApi('diverged'),ReadApi(paths=[{}]*300)):
            with self.assertRaisesRegex(ValueError,'OTA_CANDIDATE_ANCESTRY'):
                assert_current(api,BASE)

    def test_newest_failed_run_blocks_previous_green(self):
        class Api:
            def get(self,path):
                return {'workflow_runs':[{'run_number':3,'head_sha':BASE,'id':1,'event':'push',
                       'status':'completed','conclusion':'success'},
                      {'run_number':4,'head_sha':HEAD,'id':2,'event':'push',
                       'status':'in_progress','conclusion':None}]}
        with self.assertRaisesRegex(ValueError,'OTA_WAIT_FOR_GREEN_MAIN'):
            poll(Api())

    def test_redirect_pinned_and_no_authorization_forward(self):
        class Stub(GitHub):
            def __init__(self,url):
                self.url=url
                self.calls=[]
            def _request(self,url,limit,auth,allow_redirect=False):
                self.calls.append((url,auth,allow_redirect))
                return self.url if len(self.calls)==1 else b'zip'
        good=Stub('https://productionresultssa0.blob.core.windows.net/artifacts/file.zip?grant=x')
        self.assertEqual(good.artifact_bytes(1),b'zip')
        self.assertEqual(good.calls[1][1:],(False,False))
        for url in ('https://productionresultssa0.blob.core.windows.net.example.com/artifact',
                    'https://api.github.com/artifact','http://productionresultssa0.blob.core.windows.net/artifact'):
            bad=Stub(url)
            with self.assertRaisesRegex(ValueError,'OTA_ARTIFACT_REDIRECT'):
                bad.artifact_bytes(1)
            self.assertEqual(len(bad.calls),1)

    def test_stage_replay_and_conflict(self):
        with tempfile.TemporaryDirectory() as t:
            root=Path(t)
            proof={'commit':BASE}
            self.assertEqual(stage(root,proof,b'zip1'),'staged')
            self.assertEqual(stage(root,proof,b'zip1'),'already-staged')
            with self.assertRaisesRegex(ValueError,'OTA_STAGED_BYTES_CHANGED'):
                stage(root,proof,b'zip2')
            self.assertEqual(list(root.iterdir()),[root/(BASE+'.zip')])
            self.assertEqual((root/(BASE+'.zip')).read_bytes(),b'zip1')

    def test_runner_is_exact_expected_transform(self):
        prefix=b'# no app startup\nSet-StrictMode -Version Latest'
        hook=b"\n(Join-Path $agentRuntimeRoot 'Run-SettlementActual.ps1')"
        files={key:key.encode() for key in COMPANIONS}
        variants=list(runner_variants(prefix+hook,files))
        self.assertEqual(len(variants),4)
        for result in variants:
            self.assertEqual(result.count(b'OTA_SETTLEMENT_PAYLOAD_INTEGRITY'),1)
            self.assertNotIn(b'$agentRuntimeRoot',result)
            self.assertIn(hashlib.sha256(files[COMPANIONS[0]]).hexdigest().upper().encode(),result)
        with self.assertRaisesRegex(ValueError,'OTA_GENERATED_RUNNER_SCOPE'):
            list(runner_variants(prefix+hook+hook,files))


if __name__=='__main__':
    unittest.main()
