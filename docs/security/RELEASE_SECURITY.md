# Release security standard (SIG ACTIVA)

Applies to every change. AGENTS.md is mandatory for all contributors.

## Required merge evidence

1. Source and dependency identity: official maintainer, release notes, license,
   known compromise history, exact versions and transitive lockfile review.
   Reject unknown binary blobs, unsigned downloaders, suspicious/abandoned
   packages and obfuscation. An advisory with an available fix must be fixed,
   with regression tests; do not ignore it merely because it is dev-only.
2. Run the unfiltered `pnpm audit --audit-level low`, not only --prod;
   frozen lockfile, source policy and security tests; relevant business tests,
   typecheck and production build; check secrets and data leakage. A zero
   advisory count is neither a malware scan nor proof of safety.
3. All PRs run the same mandatory `security-policy` check. Main should require
   that check and successful relevant regression/preview checks, no direct
   or force pushes, no deletion. Path-filtered checks must not be configured
   as globally required unless they always emit a terminal status. Repository
   protection is a separate GitHub administrator setting, not enabled by a file.
4. Pin external Actions to full verified commit SHAs; review updates deliberately.
   CI uses read-only permissions, no checkout credentials and no production
   secrets for untrusted PRs. Never use pull_request_target to run PR code.
5. Document any remaining risks, approval and post-deploy read-only smoke.

## Windows installer / OTA publication gate (trusted publisher, not CI signing)

The checked-in first-install builder makes a signed ZIP, not an NSIS EXE.
The OTA workflow produces an **unsigned candidate** with source commit and file
hashes. None of these facts confirms the provenance or safety of a separate
SpiderBanner.dll found on a PC.

- Independently resolve the approved source commit and candidate metadata;
  use the existing `validate_trusted_ota_artifact.py` and signed manifest
  verification. Check all external input locks including nested runtime archives,
  approved origins, exact library versions and SHA-256 values.
- Validate final bytes (after signing, for native executables), inspect nested
  ZIP contents in isolation without launching them and preserve exact hashes.
  For EXE/MSI/DLL validate Authenticode status and expected publisher/certificate
  chain where applicable. The existing RSA manifest seal is not Authenticode.
  Antivirus scanning is risk-based, not a mandatory gate for every development
  or release; follow applicable corporate endpoint policy. When scanning is
  appropriate, use an isolated authorized Windows host with current protection.
- When a scan is warranted, run `scripts/security/Test-WindowsReleaseArtifact.ps1` on the exact final
  package, supplying the independently known SHA-256 and evidence output path.
  It is a local read-only scan tool, does not install/execute the artifact,
  does not change Defender settings, and exits nonzero if scan is unavailable,
  stale, non-clean, or bytes change. It is not a replacement for the independent
  publisher's manifest verification or corporate EDR. Scan the unpacked
  individual contents as well where archive coverage is insufficient.
- Keep provenance evidence privately with release ID, source SHA, final hash,
  version, relevant vendor signature evidence and reviewer. For scans performed,
  record engine/intelligence, timestamp and result. Never upload sensitive
  company data to a public scanner.
- Missing required signatures, an unresolved detection, unresolved provenance, or failed
  Windows smoke test => no publication/OTA promotion. A suspected false positive
  remains blocked until investigated and explicitly cleared by authorized security
  personnel/vendor, not by exclusion or bypass.
- Source and artifact checks are point-in-time. Future antivirus intelligence
  may flag even a legitimate signed file. If detected, stop distribution,
  preserve hash/detection name/version, investigate and contact the vendor
  via the approved security process.

## Follow-ups requiring separate rollout

Nonce CSP requires dynamic rendering and verified browser/performance tests
(including worker/PWA, GSAP and export flows); do not remove inline allowances
blindly. Persisted per-session revocation needs a reviewed DB migration, backfill/
legacy session strategy, and controlled production DDL per AGENTS.md. Neither
can be declared complete by policy alone. Monitor structured security events
without recording passwords, tokens, SAP data or sensitive request bodies.
