#!/usr/bin/env python3
"""Fetch and stage a verified SIG Activa OTA candidate; never sign or execute it."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

from validate_trusted_ota_artifact import (
    GIT, MAX, PATHS, REPO, WORKFLOW, require, verify_candidate,
)

API = 'https://api.github.com'
PREFIX = f'/repos/{REPO}'
WATCH = {'scripts/desktop-agent/'+x for x in PATHS} | {
    'scripts/desktop-agent/ota/Prepare-SettlementParallelPayload.ps1',
    'scripts/desktop-agent/ota/Build-MainOtaCandidate.ps1',
    'scripts/desktop-agent/ota-release.py', WORKFLOW,
}
WORKFLOW_ID = 462274142
DOWNLOAD_HOST = re.compile(r'productionresultssa[0-9]+\.blob\.core\.windows\.net')
HOOK = "(Join-Path $agentRuntimeRoot 'Run-SettlementActual.ps1')"
NEW_HOOK = "(Join-Path $PSScriptRoot 'Run-SettlementActual.ps1')"
ANCHOR = 'Set-StrictMode -Version Latest'
COMPANIONS = ('Run-SettlementActual.ps1', 'settlement/settlement_actual_adapter.py',
              'settlement/settlement_test_adapter.py', 'settlement/settlement_koc4_parallel.py')
GUARD = """$settlementOtaFiles=@{
@@ENTRIES@@
}
foreach($settlementOtaFile in $settlementOtaFiles.Keys){
 $settlementOtaPath=Join-Path $PSScriptRoot $settlementOtaFile
 $settlementOtaItem=Get-Item -LiteralPath $settlementOtaPath -Force -ErrorAction Stop
 if($settlementOtaItem.PSIsContainer -or
    ($settlementOtaItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    ($settlementOtaItem.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Get-FileHash -LiteralPath $settlementOtaPath).Hash -cne $settlementOtaFiles[$settlementOtaFile]){
  throw 'OTA_SETTLEMENT_PAYLOAD_INTEGRITY'
 }
}"""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class GitHub:
    def __init__(self, token):
        require(isinstance(token,str) and re.fullmatch(r'[A-Za-z0-9_]+',token), 'OTA_GITHUB_AUTH_MISSING')
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect())

    def _request(self, url, limit, auth, allow_redirect=False):
        headers = {'User-Agent':'SIGActiva-Trusted-OtaPublisher/1'}
        if auth:
            require(url.startswith(API+PREFIX+'/'), 'OTA_API_URL')
            headers.update(Authorization='Bearer '+self.token,
                           Accept='application/vnd.github+json',
                           **{'X-GitHub-Api-Version':'2022-11-28'})
        request = urllib.request.Request(url, headers=headers)
        try:
            with self.opener.open(request, timeout=25) as response:
                data = response.read(limit+1)
                require(len(data)<=limit,'OTA_HTTP_SIZE')
                return data
        except urllib.error.HTTPError as exc:
            with exc:
                if allow_redirect and exc.code==302:
                    return exc.headers.get('Location')
                raise ValueError(f'OTA_HTTP_{exc.code}') from None
        except urllib.error.URLError:
            raise ValueError('OTA_HTTP_CONNECTION') from None

    def get(self, path):
        return json.loads(self._request(API+PREFIX+path, 12*1024*1024, True))

    def artifact_bytes(self, artifact_id):
        require(type(artifact_id) is int and artifact_id>0,'OTA_ARTIFACT_ID')
        url = self._request(API+PREFIX+f'/actions/artifacts/{artifact_id}/zip', MAX+131072, True, True)
        require(type(url) is str and len(url)<=4096,'OTA_ARTIFACT_REDIRECT')
        item = urllib.parse.urlsplit(url)
        require(item.scheme=='https' and DOWNLOAD_HOST.fullmatch(item.netloc)
                and item.path.startswith('/') and not item.fragment,'OTA_ARTIFACT_REDIRECT')
        return self._request(url, MAX+131072, False)


def git_blob(data):
    return hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()


def windows_checkout(data):
    return data.replace(b'\r\n',b'\n').replace(b'\n',b'\r\n')


def runner_variants(raw, companion_files):
    source = raw.decode('utf-8-sig')
    require(source.count(HOOK)==1 and source.count(ANCHOR)==1,'OTA_GENERATED_RUNNER_SCOPE')
    source = source.replace(HOOK, NEW_HOOK)
    rows = [f" '{path}' = '{hashlib.sha256(companion_files[path]).hexdigest().upper()}'"
            for path in COMPANIONS]
    # PowerShell source/checkouts may use LF or CRLF. Account only for templates
    # using these two known encodings; do not normalize the received ZIP.
    for guard_nl in ('\n','\r\n'):
        for runtime_nl in ('\n','\r\n'):
            guard = GUARD.replace('\n',guard_nl).replace('@@ENTRIES@@',runtime_nl.join(rows))
            yield source.replace(ANCHOR,ANCHOR+runtime_nl+guard).encode('utf-8')


def main_head(api):
    doc = api.get('/git/ref/heads/main')
    head = doc.get('object',{}).get('sha','')
    require(isinstance(head,str) and GIT.fullmatch(head) and doc.get('ref')=='refs/heads/main',
            'OTA_MAIN_SHA')
    return head


def assert_current(api, commit):
    head = main_head(api)
    if head==commit:
        return head
    comparison = api.get('/compare/'+commit+'...'+head+'?per_page=1')
    paths = comparison.get('files')
    require(comparison.get('status')=='ahead'
            and comparison.get('merge_base_commit',{}).get('sha')==commit
            and isinstance(paths,list) and len(paths)<300,'OTA_CANDIDATE_ANCESTRY')
    require(not any(x.get('filename') in WATCH or x.get('previous_filename') in WATCH
                    for x in paths),'OTA_NEWER_MANAGED_CHANGE')
    return head


def poll(api):
    path = f'/actions/workflows/{WORKFLOW_ID}/runs?branch=main&event=push&per_page=30'
    doc = api.get(path)
    runs = doc.get('workflow_runs')
    require(isinstance(runs,list) and runs and all(type(x.get('run_number')) is int for x in runs),
            'OTA_NO_TRUSTED_RUN')
    latest = max(runs,key=lambda x:x['run_number'])
    commit, run_id = latest.get('head_sha'), latest.get('id')
    require(isinstance(commit,str) and GIT.fullmatch(commit) and type(run_id) is int
            and latest.get('event')=='push' and latest.get('status')=='completed'
            and latest.get('conclusion')=='success','OTA_WAIT_FOR_GREEN_MAIN')
    head = assert_current(api,commit)
    run = api.get(f'/actions/runs/{run_id}')
    require(run.get('id')==run_id and run.get('event')=='push'
            and run.get('workflow_id')==WORKFLOW_ID and run.get('path')==WORKFLOW,'OTA_UNTRUSTED_RUN')
    name = 'desktop-agent-unsigned-'+commit
    found = api.get(f'/actions/runs/{run_id}/artifacts?name='+name)
    rows = found.get('artifacts',[])
    require(len(rows)==1 and rows[0].get('name')==name,'OTA_ARTIFACT_NOT_UNIQUE')
    artifact = rows[0]
    archive = api.artifact_bytes(artifact.get('id'))
    proof = verify_candidate(run,artifact,commit,archive)
    with zipfile.ZipFile(io.BytesIO(archive)) as outer:
        receipt = json.loads(outer.read('candidate.json'))
        zipbytes = outer.read('package.zip')
    with zipfile.ZipFile(io.BytesIO(zipbytes)) as inner:
        payload = {name:inner.read(name) for name in PATHS}
    source = {}
    for entry in receipt['files']:
        relative = entry['path']
        full = 'scripts/desktop-agent/'+relative
        document = api.get('/contents/'+full+'?ref='+commit)
        require(document.get('type')=='file' and document.get('encoding')=='base64'
                and document.get('path')==full and document.get('sha')==entry['gitBlob'],
                'OTA_GIT_SOURCE')
        data = base64.b64decode(''.join(document['content'].splitlines()),validate=True)
        require(len(data)<=2*1024*1024 and git_blob(data)==entry['gitBlob'],'OTA_GIT_BLOB')
        source[relative] = data
    for path in COMPANIONS:
        require(payload[path] in (source[path],windows_checkout(source[path])),
                'OTA_COMPANION_NOT_GIT_SOURCE')
    raw = source['Run-DesktopAgent.ps1']
    require(any(payload['Run-DesktopAgent.ps1'] in runner_variants(x,payload)
                for x in (raw,windows_checkout(raw))),
            'OTA_GENERATED_RUNNER_NOT_GIT_SOURCE')
    require(main_head(api)==head,'OTA_MAIN_MOVED_RETRY')
    return {**proof,'runId':run_id,'artifactId':artifact['id'],'artifactDigest':artifact['digest']}, archive


def stage(out, proof, archive):
    """Atomic single-file staging. The signer must independently verify again."""
    require(out.is_dir() and not out.is_symlink()
            and not getattr(out.lstat(),'st_file_attributes',0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
            'OTA_STAGING_ROOT')
    require(GIT.fullmatch(proof['commit']),'OTA_STAGE_COMMIT')
    final = out/(proof['commit']+'.zip')
    def check_existing():
        require(final.is_file() and not final.is_symlink()
                and not getattr(final.lstat(),'st_file_attributes',0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                and final.stat().st_size==len(archive) and final.read_bytes()==archive,
                'OTA_STAGED_BYTES_CHANGED')
        return 'already-staged'
    if final.exists() or final.is_symlink():
        return check_existing()
    with tempfile.NamedTemporaryFile(dir=out, delete=False, suffix='.tmp') as tmp:
        tmp.write(archive)
        tmp.flush()
        os.fsync(tmp.fileno())
    try:
        # Windows rename is atomic and fails if the destination exists.
        if os.name=='nt':
            os.rename(tmp.name, final)
        else:
            os.link(tmp.name, final)
    except FileExistsError:
        return check_existing()
    finally:
        Path(tmp.name).unlink(missing_ok=True)
    return 'staged'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage', type=Path, help='Private existing folder; omit to verify only')
    args = parser.parse_args()
    try:
        proof, archive = poll(GitHub(os.environ.get('SIG_OTA_GITHUB_READ_TOKEN')))
        status = stage(args.stage,proof,archive) if args.stage else 'verified'
        print(json.dumps({**proof,'status':status}))
    except ValueError as exc:
        message = str(exc)
        print(json.dumps({'status':'held','reason':message if re.fullmatch(r'OTA_[A-Z0-9_]+',message) else 'OTA_INVALID_RESPONSE'}))
        return 2
    except Exception:
        print(json.dumps({'status':'held','reason':'OTA_POLL_FAILED'}))
        return 2
    return 0


if __name__=='__main__':
    raise SystemExit(main())
