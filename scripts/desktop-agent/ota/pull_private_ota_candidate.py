#!/usr/bin/env python3
"""One manual, authenticated read of the private SIG Activa publisher source."""
import argparse
import json
import os
from pathlib import Path
import re
import urllib.error
import urllib.parse
import urllib.request

from poll_trusted_ota_candidate import (
    GIT, PATHS, WORKFLOW_ID, NoRedirect, poll, require, stage,
)

ENDPOINT = 'https://sigactiva.vercel.app/api/internal/ota-publisher/source'
MAX_RESPONSE = 3 * 1024 * 1024
SOURCE_PREFIX = '/contents/scripts/desktop-agent/'


class SigActivaSource:
    def __init__(self, token):
        require(isinstance(token,str) and re.fullmatch(r'[A-Za-z0-9_-]{43,128}',token),
                'OTA_RELAY_KEY_MISSING')
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect())

    def _get(self, op, **query):
        url = ENDPOINT+'?'+urllib.parse.urlencode({'op':op,**query})
        request = urllib.request.Request(url,headers={
            'Authorization':'Bearer '+self.token,'User-Agent':'SIGActiva-ManualOtaPublisher/1',
        })
        try:
            with self.opener.open(request,timeout=25) as response:
                data = response.read(MAX_RESPONSE+1)
                require(len(data)<=MAX_RESPONSE,'OTA_RELAY_TOO_LARGE')
                return data
        except urllib.error.HTTPError as exc:
            with exc:
                raise ValueError(f'OTA_RELAY_HTTP_{exc.code}') from None
        except urllib.error.URLError:
            raise ValueError('OTA_RELAY_CONNECTION') from None

    def get(self, path):
        if path=='/git/ref/heads/main':
            raw = self._get('head')
        elif path==f'/actions/workflows/{WORKFLOW_ID}/runs?branch=main&event=push&per_page=30':
            raw = self._get('runs')
        elif (m:=re.fullmatch(r'/compare/([a-f0-9]{40})\.\.\.([a-f0-9]{40})\?per_page=1',path)):
            raw = self._get('compare',a=m[1],b=m[2])
        elif (m:=re.fullmatch(r'/actions/runs/([1-9][0-9]{0,14})',path)):
            raw = self._get('run',id=m[1])
        elif (m:=re.fullmatch(r'/actions/runs/([1-9][0-9]{0,14})/artifacts\?name=desktop-agent-unsigned-[a-f0-9]{40}',path)):
            raw = self._get('artifacts',id=m[1])
        elif path.startswith(SOURCE_PREFIX):
            content = path.removeprefix(SOURCE_PREFIX).split('?ref=')
            require(len(content)==2 and content[0] in PATHS and GIT.fullmatch(content[1]),
                    'OTA_RELAY_CLIENT_SCOPE')
            raw = self._get('blob',file=content[0],commit=content[1])
        else:
            raise ValueError('OTA_RELAY_CLIENT_SCOPE')
        return json.loads(raw)

    def artifact_bytes(self, artifact_id):
        require(type(artifact_id) is int and 0<artifact_id<10**15,'OTA_ARTIFACT_ID')
        return self._get('download',id=artifact_id)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--stage',type=Path)
    args=p.parse_args()
    try:
        proof, archive = poll(SigActivaSource(os.environ.get('SIG_OTA_PUBLISHER_RELAY_KEY')))
        result = stage(args.stage,proof,archive) if args.stage else 'verified'
        print(json.dumps({**proof, 'status':result}))
    except ValueError as exc:
        reason = str(exc)
        print(json.dumps({'status':'held','reason':reason if re.fullmatch(r'OTA_[A-Z0-9_]+',reason) else 'OTA_INVALID_RESPONSE'}))
        return 2
    except Exception:
        print(json.dumps({'status':'held','reason':'OTA_POLL_FAILED'}))
        return 2
    return 0


if __name__=='__main__':
    raise SystemExit(main())
