#!/usr/bin/env python3
"""Read-only gates for side-by-side OTA adoption. Never enroll, install, or start a worker."""
import argparse
import datetime as dt
import json
import pathlib
import re
import stat
import tempfile
import uuid
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

loader = SourceFileLoader("ota_release", str(pathlib.Path(__file__).with_name("ota-release.py")))
spec = spec_from_loader(loader.name, loader)
release = module_from_spec(spec)
loader.exec_module(release)

REQUIRED = {
    "ota/Start-VerifiedDesktopAgentSlot.ps1",
    "ota/Invoke-DesktopAgentOtaOneShotProcess.ps1",
    "ota/Invoke-DesktopAgentOtaOneShot.mjs",
    "ota/Publish-OtaWorkerStartupProof.ps1",
    "ota/NativeLauncher.ps1",
    "ota/Install-DesktopAgentOta.ps1",
    "ota/Verify-DesktopAgentPackage.ps1",
}
HEX = re.compile(r"[a-f0-9]{64}")
SEMVER = re.compile(r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}")
MANIFEST = {"schemaVersion", "platform", "architecture", "channel", "releaseId", "version",
            "sequence", "notBefore", "expiresAt", "packageSha256", "packageBytes", "files"}


def safe_file(path):
    path = pathlib.Path(path).absolute()
    for item in (path, *path.parents):
        meta = item.lstat()
        if stat.S_ISLNK(meta.st_mode) or getattr(meta, "st_file_attributes", 0) & 0x400:
            raise ValueError("Input links and reparse points are forbidden")
    if not path.is_file():
        raise ValueError("Input must be a regular file")
    return path


def read(path, limit):
    path = safe_file(path)
    with path.open("rb") as data:
        contents = data.read(limit + 1)
    if len(contents) > limit or not contents:
        raise ValueError("Invalid input size")
    return contents


def strict_json(raw):
    def object_pairs(pairs):
        result = {}
        for name, value in pairs:
            if name in result:
                raise ValueError("Duplicate JSON key")
            result[name] = value
        return result
    return json.loads(raw, object_pairs_hook=object_pairs)


def matches_pin(data, expected):
    return isinstance(expected, str) and HEX.fullmatch(expected) and release.sha(data) == expected


def check(x, now=None):
    lock_bytes = read(x.components_lock, 65536)
    if not matches_pin(lock_bytes, x.components_lock_sha256):
        raise ValueError("Reviewed component lock digest mismatch")
    lock = strict_json(lock_bytes)
    if not isinstance(lock, dict) or not REQUIRED.issubset(lock) or len(lock) > 128:
        raise ValueError("Missing reviewed bootstrap components")
    for rel, digest in lock.items():
        parts = release.canonical_path(rel)
        if parts[0] != "ota":
            raise ValueError("Lock must contain only reviewed OTA source files")
        if not matches_pin(read(x.components_root.joinpath(*parts), 2*1024*1024), digest):
            raise ValueError(f"Reviewed component mismatch: {rel}")
    public = read(x.publisher, 8192)
    if b"-----BEGIN PUBLIC KEY-----" not in public or b"PRIVATE KEY" in public:
        raise ValueError("Pinned publisher must be an SPKI public key")
    der = release.openssl(["pkey", "-pubin", "-outform", "DER"], public)
    bits = re.search(rb"Public-Key: \(([0-9]+) bit\)", release.openssl(["rsa", "-pubin", "-text", "-noout"], public))
    if not bits or int(bits[1]) < 3072 or not matches_pin(der, x.publisher_spki_sha256):
        raise ValueError("Pinned RSA publisher mismatch")
    raw, sig = read(x.seed / "manifest.json", 65536), read(x.seed / "manifest.sig", 1024)
    with tempfile.TemporaryDirectory(prefix="sig-ota-proof-") as tmp:
        pin, signature = pathlib.Path(tmp, "public.pem"), pathlib.Path(tmp, "manifest.sig")
        pin.write_bytes(public)
        signature.write_bytes(sig)
        release.openssl(["dgst", "-sha256", "-verify", str(pin), "-signature", str(signature)], raw)
    seed = strict_json(raw)
    if not isinstance(seed, dict) or set(seed) != MANIFEST or (
        seed["schemaVersion"], seed["platform"], seed["architecture"], seed["channel"]
    ) != (1, "windows", "x64", x.channel) or str(uuid.UUID(seed["releaseId"])) != seed["releaseId"] or uuid.UUID(seed["releaseId"]).int == 0:
        raise ValueError("Unexpected signed seed metadata")
    now = now or dt.datetime.now(dt.timezone.utc)
    start, end = [dt.datetime.fromisoformat(seed[k].replace("Z", "+00:00")) for k in ("notBefore", "expiresAt")]
    if not start <= now < end:
        raise ValueError("Seed signature is outside its valid interval")
    seed_bytes, seed_files = release.read_payload(safe_file(x.seed / "package.zip"))
    candidate_bytes, candidate_files = release.read_payload(safe_file(x.candidate))
    if (seed["packageBytes"] != len(seed_bytes) or not matches_pin(seed_bytes, seed["packageSha256"])
            or not matches_pin(seed_bytes, x.seed_sha256) or seed["files"] != seed_files):
        raise ValueError("Signed seed does not match its ZIP")
    if not matches_pin(candidate_bytes, x.candidate_sha256):
        raise ValueError("Reviewed candidate digest mismatch")
    if any(len(files) != 1 or files[0]["path"] != "Run-DesktopAgent.ps1" or not 0 < files[0]["bytes"] <= 2*1024*1024
           for files in (seed_files, candidate_files)):
        raise ValueError("This pilot preflight accepts runner-only packages")
    if seed_files == candidate_files or not SEMVER.fullmatch(seed["version"]) or not SEMVER.fullmatch(x.candidate_version) or seed["version"] == x.candidate_version or (
        type(seed["sequence"]) is not int or not 0 < seed["sequence"] < x.candidate_sequence <= 2147483647
    ):
        raise ValueError("Candidate must have a distinct runner, version, and higher sequence")
    return dict(status="PREFLIGHT_COMPONENTS_VERIFIED_NOT_INSTALLED", channel=x.channel,
                seedSequence=seed["sequence"], seedSha256=release.sha(seed_bytes),
                candidateSequence=x.candidate_sequence, candidateSha256=x.candidate_sha256,
                componentsLockSha256=x.components_lock_sha256)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for path in ("seed", "candidate", "publisher", "components-root", "components-lock"):
        parser.add_argument("--" + path, required=True, type=pathlib.Path)
    for value in ("seed-sha256", "candidate-sha256", "publisher-spki-sha256", "components-lock-sha256", "candidate-version"):
        parser.add_argument("--" + value, required=True)
    parser.add_argument("--candidate-sequence", required=True, type=int)
    parser.add_argument("--channel", choices=("staging", "production"), required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(check(args)))
    except (ValueError, TypeError, KeyError, OSError, release.zipfile.BadZipFile, release.subprocess.CalledProcessError):
        parser.exit(2, "OTA adoption preflight rejected: verify reviewed pins, signed seed and package metadata.\n")


if __name__ == "__main__":
    main()
