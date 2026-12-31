#!/usr/bin/env python3
"""Validate an immutable, keyless OTA candidate before a trusted publisher signs it.

Metadata arguments are expected from the publisher's authenticated GitHub API
client, not from the artifact or a webhook body. This command never signs or
executes a candidate and never extracts files to the filesystem.
"""
import argparse
import hashlib
import io
import json
import pathlib
import re
import stat
import zipfile

REPO='mkhoirulhuda86/SIG-ACTIVA'
REPO_ID=1196965553
WORKFLOW='.github/workflows/desktop-agent-ota-from-main.yml'
PATHS={'Run-DesktopAgent.ps1','Run-SettlementActual.ps1',
       'settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py',
       'settlement/settlement_koc4_parallel.py'}
SHARED_PATHS=set(json.loads(pathlib.Path(__file__).with_name('shared-session-files.json').read_text(encoding='utf8')))
LEGACY_SHARED_PATHS=set(json.loads(pathlib.Path(__file__).with_name('shared-session-legacy-files.json').read_text(encoding='utf8')))
MAX=8*1024*1024
HEX=re.compile(r'^[a-f0-9]{64}$')
GIT=re.compile(r'^[a-f0-9]{40}$')

def require(condition, code):
    if not condition:
        raise ValueError(code)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def check_regular(info):
    require(not info.is_dir() and not info.flag_bits & 1
            and stat.S_IFMT(info.external_attr >> 16) in (0,stat.S_IFREG)
            and info.external_attr & 0x410 == 0, 'OTA_ARTIFACT_NOT_REGULAR')

def authenticated_run(run, artifact, current_build_sha):
    require(isinstance(current_build_sha,str) and GIT.fullmatch(current_build_sha), 'OTA_MAIN_SHA')
    require(run.get('repository',{}).get('full_name')==REPO
            and run.get('head_repository',{}).get('full_name')==REPO
            and run.get('path')==WORKFLOW and run.get('head_branch')=='main'
            and run.get('event') in ('push','workflow_dispatch')
            and run.get('status')=='completed' and run.get('conclusion')=='success'
            and run.get('head_sha')==current_build_sha,'OTA_UNTRUSTED_RUN')
    wr=artifact.get('workflow_run') or {}
    require(type(run.get('id')) is int and wr.get('id')==run['id']
            and wr.get('repository_id')==REPO_ID and wr.get('head_repository_id')==REPO_ID
            and wr.get('head_branch')=='main' and wr.get('head_sha')==current_build_sha
            and artifact.get('name')=='desktop-agent-unsigned-'+current_build_sha
            and artifact.get('expired') is False,'OTA_UNTRUSTED_ARTIFACT')
    digest=artifact.get('digest')
    require(isinstance(digest,str) and digest.startswith('sha256:') and HEX.fullmatch(digest[7:]),'OTA_ARTIFACT_DIGEST')
    return digest[7:]

def verify_candidate(run, artifact, current_build_sha, archive):
    digest=authenticated_run(run,artifact,current_build_sha)
    require(len(archive)<=MAX+131072 and sha(archive)==digest,'OTA_ARTIFACT_BYTES')
    with zipfile.ZipFile(io.BytesIO(archive)) as outer:
        require(sorted(outer.namelist())==['candidate.json','package.zip'],'OTA_ARTIFACT_LAYOUT')
        for info in outer.infolist():
            check_regular(info)
            require(0<info.file_size<=(MAX if info.filename=='package.zip' else 65536),'OTA_ARTIFACT_SIZE')
        receipt=json.loads(outer.read('candidate.json'))
        payload=outer.read('package.zip')
    require(receipt.get('schema')==1 and receipt.get('sourceCommit')==current_build_sha
            and receipt.get('repository')==REPO and receipt.get('layout') in ('settlement-v2','hpp-settlement-v3','shared-session-v3')
            and receipt.get('requiresPublisher') is True and receipt.get('packageBytes')==len(payload)
            and receipt.get('packageSha256')==sha(payload),'OTA_CANDIDATE_RECEIPT')
    allowed={'settlement-v2':PATHS,'hpp-settlement-v3':LEGACY_SHARED_PATHS,'shared-session-v3':SHARED_PATHS}[receipt['layout']]
    files=receipt.get('files') or []
    require(len(files)==len(allowed) and {r.get('path') for r in files}==allowed,'OTA_CANDIDATE_PATHS')
    by_path={r['path']:r for r in files}
    with zipfile.ZipFile(io.BytesIO(payload)) as inner:
        require(len(inner.infolist())==len(allowed) and set(inner.namelist())==allowed,'OTA_PAYLOAD_SCOPE')
        total=0
        for info in inner.infolist():
            check_regular(info)
            total+=info.file_size
            require(0<info.file_size<=2*1024*1024 and total<=MAX,'OTA_PAYLOAD_SIZE')
            entry=by_path[info.filename]
            require(isinstance(entry.get('gitBlob'),str) and GIT.fullmatch(entry['gitBlob'])
                    and sha(inner.read(info))==entry.get('sha256'),'OTA_PAYLOAD_HASH')
    return {'commit':current_build_sha,'packageSha256':sha(payload),'files':len(files)}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('run','artifact','archive'):
        p.add_argument('--'+name,type=pathlib.Path,required=True)
    p.add_argument('--current-build-sha',required=True,help='Latest approved runner commit on protected main, resolved independently')
    args=p.parse_args()
    for file in (args.run,args.artifact):
        require(file.is_file() and file.stat().st_size<=131072,'OTA_METADATA_SIZE')
    require(args.archive.is_file() and args.archive.stat().st_size<=MAX+131072,'OTA_ARTIFACT_SIZE')
    print(json.dumps(verify_candidate(json.loads(args.run.read_bytes()),json.loads(args.artifact.read_bytes()),args.current_build_sha,args.archive.read_bytes())))

if __name__=='__main__':
    main()
