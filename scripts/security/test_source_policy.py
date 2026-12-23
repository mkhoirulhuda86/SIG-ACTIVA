import importlib.util
import json
import pathlib
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('policy', pathlib.Path(__file__).with_name('source-policy.py'))
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)

class SourcePolicyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name)
        (self.root / '.github/workflows').mkdir(parents=True)
        self.package = self.root / 'package.json'
        self.package.write_text(json.dumps({'dependencies': {'safe-example': '^1.2.3'}}))
        self.lock = self.root / 'pnpm-lock.yaml'
        self.lock.write_text('packages:\n  example@1.2.3:\n    resolution: {integrity: sha512-abc= }\n')
        self.action = self.root / '.github/workflows/check.yml'
        self.action.write_text('      - uses: actions/checkout@'+'a'*40+' # pinned\n')
    def test_valid_metadata(self):
        self.assertEqual(policy.dependency_errors(self.root), [])
    def test_reject_unapproved_source(self):
        for src in ['https://example.invalid/p.tgz','git+https://example.invalid/p','file:../p','npm:another-package@1.0.0']:
            self.package.write_text(json.dumps({'dependencies': {'example':src}}))
            self.assertTrue(policy.dependency_errors(self.root), src)
    def test_reject_unpinned_action(self):
        self.action.write_text('      - uses: actions/checkout@v4\n')
        self.assertTrue(policy.dependency_errors(self.root))
    def test_reject_lock_without_integrity(self):
        self.lock.write_text('    resolution: {tarball: https://example.invalid/p.tgz}\n')
        self.assertTrue(policy.dependency_errors(self.root))
    def test_approved_sheetjs_only_exact_hash(self):
        self.package.write_text(json.dumps({'dependencies': {'xlsx':policy.APPROVED_TARBALL}}))
        self.lock.write_text(f'    resolution: {{integrity: {policy.APPROVED_INTEGRITY}, tarball: {policy.APPROVED_TARBALL}}}\n')
        self.assertEqual(policy.dependency_errors(self.root), [])
        self.lock.write_text(f'    resolution: {{integrity: sha512-fake, tarball: {policy.APPROVED_TARBALL}}}\n')
        self.assertTrue(policy.dependency_errors(self.root))
    def test_block_binaries_and_disguised_pe(self):
        data=bytearray(68);data[:2]=b'MZ';data[60:64]=(64).to_bytes(4,'little');data[64:68]=b'PE\0\0'
        (self.root/'fake.txt').write_bytes(data)
        self.assertEqual(len(policy.binary_errors(self.root,['SpiderBanner.dll','unknown.ZIP','fake.txt'])),3)
    def test_block_secret_path_and_pattern_without_returning_value(self):
        secret='ghp_'+'A'*36
        (self.root/'secret.txt').write_text(secret)
        errors=policy.binary_errors(self.root,['.env','secret.txt'])
        self.assertEqual(len(errors),2)
        self.assertNotIn(secret,str(errors))
    def test_block_privileged_pull_request(self):
        self.action.write_text('on:\n  pull_request_target:\n')
        self.assertTrue(policy.dependency_errors(self.root))
    def test_normal_data_allowed(self):
        (self.root/'test.xlsx').write_bytes(b'PKfixture')
        self.assertEqual(policy.binary_errors(self.root,['test.xlsx']),[])

if __name__ == '__main__':
    unittest.main()
