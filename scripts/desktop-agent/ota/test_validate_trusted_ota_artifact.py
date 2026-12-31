import io,json,unittest,zipfile
import validate_trusted_ota_artifact as a
def pack(contents):
    stream=io.BytesIO()
    with zipfile.ZipFile(stream,'w',zipfile.ZIP_DEFLATED) as z:
        for name,data in contents.items():
            item=zipfile.ZipInfo(name)
            item.external_attr=32
            z.writestr(item,data)
    return stream.getvalue()
def fixture(shared=False,legacy_shared=False):
    commit='a'*40
    contents={p:('code:'+p).encode() for p in (a.LEGACY_SHARED_PATHS if legacy_shared else a.SHARED_PATHS if shared else a.PATHS)}
    inner=pack(contents)
    receipt=dict(schema=1,repository=a.REPO,sourceCommit=commit,packageSha256=a.sha(inner),
                 packageBytes=len(inner),layout='hpp-settlement-v3' if legacy_shared else 'shared-session-v3' if shared else 'settlement-v2',requiresPublisher=True,
                 files=[dict(path=p,gitBlob='b'*40,sha256=a.sha(d)) for p,d in contents.items()])
    archive=pack({'candidate.json':json.dumps(receipt).encode(),'package.zip':inner})
    run=dict(id=17,repository=dict(full_name=a.REPO),head_repository=dict(full_name=a.REPO),path=a.WORKFLOW,
             head_branch='main',event='push',status='completed',conclusion='success',head_sha=commit)
    artifact=dict(workflow_run={'id':17,'head_sha':commit,'head_branch':'main','repository_id':a.REPO_ID,'head_repository_id':a.REPO_ID},name='desktop-agent-unsigned-'+commit,
                  expired=False,digest='sha256:'+a.sha(archive))
    return run,artifact,commit,archive
class TrustedArtifact(unittest.TestCase):
    def test_success(self):
        self.assertEqual(a.verify_candidate(*fixture())['files'],5)
    def test_shared_layout_complete(self):
        self.assertEqual(a.verify_candidate(*fixture(shared=True))['files'],len(a.SHARED_PATHS))
    def test_legacy_shared_layout_complete(self):
        self.assertEqual(a.verify_candidate(*fixture(legacy_shared=True))['files'],20)
    def test_pr_fork_wrong_head_and_tampering_rejected(self):
        for mode in ('pr','fork','stale','modified','other_workflow','other_run'):
            r,b,c,p=fixture()
            if mode=='pr':r['event']='pull_request'
            if mode=='fork':r['head_repository']['full_name']='unrelated/other'
            if mode=='stale':c='d'*40
            if mode=='modified':p+=b'change'
            if mode=='other_workflow':r['path']='.github/workflows/other.yml'
            if mode=='other_run':b['workflow_run']['id']=18
            with self.subTest(mode=mode),self.assertRaises(ValueError):
                a.verify_candidate(r,b,c,p)
    def test_unrelated_artifact_file_rejected_even_if_digest_matches(self):
        r,b,c,_=fixture()
        p=pack({'../unrelated':'bad'})
        b['digest']='sha256:'+a.sha(p)
        with self.assertRaisesRegex(ValueError,'OTA_ARTIFACT_LAYOUT'):
            a.verify_candidate(r,b,c,p)
if __name__=='__main__':
    unittest.main()
