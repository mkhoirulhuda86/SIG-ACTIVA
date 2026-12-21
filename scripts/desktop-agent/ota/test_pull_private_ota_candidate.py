import unittest
from pull_private_ota_candidate import SigActivaSource, WORKFLOW_ID

class FixedRelay(SigActivaSource):
    def __init__(self):
        self.ops=[]
    def _get(self, op, **query):
        self.ops.append((op,query))
        return b'{}' if op!='download' else b'ZIP'

class Tests(unittest.TestCase):
    def test_maps_only_known_paths(self):
        r=FixedRelay()
        commit='a'*40
        r.get('/git/ref/heads/main')
        r.get(f'/actions/workflows/{WORKFLOW_ID}/runs?branch=main&event=push&per_page=30')
        r.get('/contents/scripts/desktop-agent/settlement/settlement_koc4_parallel.py?ref='+commit)
        self.assertEqual(r.artifact_bytes(5),b'ZIP')
        self.assertEqual([x[0] for x in r.ops],['head','runs','blob','download'])
    def test_denies_arbitrary_url_and_files(self):
        r=FixedRelay()
        for path in ('https://github.com','/other',
                     '/contents/scripts/desktop-agent/.env?ref='+'a'*40,
                     '/actions/runs/-1'):
            with self.assertRaisesRegex(ValueError,'OTA_RELAY_CLIENT_SCOPE'):
                r.get(path)
        self.assertEqual(r.ops,[])

if __name__=='__main__':
    unittest.main()
