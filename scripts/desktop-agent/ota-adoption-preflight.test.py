import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

HERE = pathlib.Path(__file__).parent
loader = SourceFileLoader("preflight", str(HERE / "ota-adoption-preflight.py"))
spec = spec_from_loader(loader.name, loader)
preflight = module_from_spec(spec)
loader.exec_module(preflight)


class AdoptionPreflightTest(unittest.TestCase):
    def test_signed_distinct_seed_and_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            bootstrap = root / "bootstrap"
            (bootstrap / "ota").mkdir(parents=True)
            pins = {}
            for filename in preflight.REQUIRED:
                data = filename.encode()
                (bootstrap / filename).write_bytes(data)
                pins[filename] = hashlib.sha256(data).hexdigest()
            lock = root / "lock.json"
            lock.write_text(json.dumps(pins))
            source = root / "source"
            source.mkdir()
            runner = source / "Run-DesktopAgent.ps1"
            runner.write_text("# seed")
            baseline, _ = preflight.release.package(source, [runner.name])
            unsigned = root / "seed.zip"
            unsigned.write_bytes(baseline)
            runner.write_text("# candidate")
            target, _ = preflight.release.package(source, [runner.name])
            candidate = root / "candidate.zip"
            candidate.write_bytes(target)
            key = root / "disposable.pem"
            key.touch(mode=0o600)
            subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:3072", "-out", str(key)], capture_output=True, check=True)
            seed = root / "seed"
            subprocess.run([sys.executable, str(HERE / "ota-release.py"), "seal", "--payload", str(unsigned), "--key", str(key), "--out", str(seed),
                            "--channel", "staging", "--sequence", "1", "--version", "1.0.0", "--expected-sha256", preflight.release.sha(baseline)], capture_output=True, check=True)
            publisher = seed / "publisher.pem"
            der = preflight.release.openssl(["pkey", "-pubin", "-outform", "DER"], publisher.read_bytes())
            args = ["--seed", seed, "--candidate", candidate, "--publisher", publisher,
                    "--components-root", bootstrap, "--components-lock", lock, "--candidate-sequence", "2",
                    "--channel", "staging", "--candidate-version", "2.0.0", "--candidate-sha256", preflight.release.sha(target),
                    "--seed-sha256", preflight.release.sha(baseline),
                    "--components-lock-sha256", preflight.release.sha(lock.read_bytes()), "--publisher-spki-sha256", preflight.release.sha(der)]

            def run(**overrides):
                updated = args.copy()
                for name, value in overrides.items():
                    updated[updated.index("--" + name.replace("_", "-")) + 1] = value
                return subprocess.run([sys.executable, str(HERE / "ota-adoption-preflight.py"), *map(str, updated)], capture_output=True)

            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout)["status"], "PREFLIGHT_COMPONENTS_VERIFIED_NOT_INSTALLED")
            for override in (dict(channel="production"), dict(candidate_sequence=1), dict(candidate_sha256="a" * 64),
                             dict(publisher_spki_sha256="b" * 64), dict(seed_sha256="c" * 64), dict(candidate=unsigned, candidate_sha256=preflight.release.sha(baseline))):
                self.assertEqual(run(**override).returncode, 2)
            manifest = seed / "manifest.json"
            original = manifest.read_bytes()
            manifest.write_bytes(original + b" ")
            self.assertEqual(run().returncode, 2)
            manifest.write_bytes(original)
            (bootstrap / "ota/NativeLauncher.ps1").write_text("# tampered component")
            self.assertEqual(run().returncode, 2)


if __name__ == "__main__":
    unittest.main()
