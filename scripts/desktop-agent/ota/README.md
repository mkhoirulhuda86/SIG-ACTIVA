# Desktop Agent OTA: isolated staging verifier prototype

This staging prototype includes a Windows package verifier and activation
controller, plus a separate fixed-origin HTTPS transport. It does not install
or start an operational worker; the Windows supervisor wiring is not complete.
The verifier accepts only the staging channel. Existing agents cannot update
until a trusted local bootstrap is installed once under the existing Windows
user. No Vercel environment, production credentials, or new Windows privilege
are needed by the verifier.

## Signed boundary

The trusted launcher embeds the RSA publisher modulus/exponent independently of
the transport API. The release signer (not the Activa app and not ordinary
operator/admin) signs the exact UTF-8 JSON bytes using detached RSA SHA-256
PKCS#1 v1.5. The manifest specifies schemaVersion, platform, architecture,
channel, releaseId, version, sequence, notBefore/expiresAt (UTC), package bytes,
package SHA-256 and an exact list of file paths, uncompressed sizes and SHA-256
digests. The expected release, version, sequence and manifest SHA-256 bind the
result to the selected assignment; the device rejects stale sequences. The
transport accepts only the configured staging origin and fixed artifact route
on that same origin. It does not follow redirects, forwards no bearer to
storage, and validates signed byte count and digest before passing the package
to the local verifier.

The prototype stages only hardcoded known code paths, rejects unlisted files,
link and directory metadata, traversal, casing aliases and file duplicates;
checks manifest/signature/time before opening the package; streams only bounded
file lengths; and checks all digests before returning STAGED. The publisher must
never sign artifacts from unreviewed builds. Package policy excludes passwords,
tokens, profiles, arbitrary URLs or process commands, and updater/trust files.

## Bootstrap/install design (activation isolated; supervisor wiring not implemented)

1. A separately trusted bootstrap binds device, target and release; it stages a
   signed package separately. Do not repurpose the SAP login endpoint.
2. Device admission and update lease acquisition must be atomic in the same
   transactional device guard as HPP, TB, settlement and login job admission.
   Defer for live work, uncertain posting, and any local driver activity.
   Pending queued jobs must take priority; never force-stop SAP or Excel.
3. Stop the interactive agent gracefully, wait until its supervisor owns an
   approved update reservation and the shared local mutex is clear, then
   atomically change a current-version pointer in a local A/B layout. Stage
   under a private non-reparse root; verify the staged payload again close to
   activation and protect the last-good slot. Prepare a complete trusted version,
   never apply in-place overwrites to arbitrary preexisting files.
4. Restart with one fixed verified launcher, same interactive SAP/Windows user
   and existing operational files in separate durable storage. Start only one
   worker. Never copy, inspect, rotate or log the DPAPI credential material,
   token, Vercel credential, or any SAP profile.
5. Health acknowledgement comes from the replacement worker, not the installer.
   Bind the one-time ack to target/device/active lease, expected manifest hash
   and running version, with a local start and readiness check that does not
   dispatch work. This is cooperative health confirmation, not hardware-backed
   endpoint attestation. Persist the monotonic release sequence and local state
   atomically. If launch fails, restores last-good and reports ROLLED_BACK.
   Future operator-requested downgrade needs a distinct signed newer-sequence
   release, not bypass of sequence checks. Crash recovery can only select the
   last trusted slot within the current transaction.
6. Promote after one staging/canary PC, then a small explicitly selected
   production cohort and verification. Portal reports waiting for idle, queued
   offline, in progress, healthy on new version, rolled back, or failed.
   Turn off new assignment/claim behind a default-off gate without changing
   running job states. Never make workers depend on OTA endpoint availability.

## Synthetic tests

    node --test scripts/desktop-agent/ota/staging-transport.test.mjs lib/desktop-agent/ota-integration.test.cjs

The integration test drives two paired test devices through the actual staging
application routes and disposable Postgres schema, including a verified update
and a verified rollback. It substitutes fixture bytes for storage and
synthetic observations for the Windows supervisor. This is not a live Windows
restart/rollback or a release gate by itself.

    pwsh -NoProfile -File ./scripts/desktop-agent/ota/Test-DesktopAgentPackage.ps1

Tests generate an ephemeral in-memory RSA key, write only to the random local
temporary fixture directory and never execute the payload. Windows release
gates still include target cross-device/revocation/expiry, repeat and downgrade,
interrupted download and rename, offline delivery, busy and uncertain-job
deferral, app and PC reboot between each phase, successful canary acknowledgement,
failed new startup rollback, and retention of operational files/configuration.

Activation lifecycle additions can be tested with:

    pwsh -NoProfile -File ./scripts/desktop-agent/ota/Test-DesktopAgentActivation.ps1

The local state root needs a seeded current.json/slots directory. The
prototype takes a local idle-reservation callback that must acquire and hold
both workstation job admission guards; a no-reservation result defers.
A standalone supervisor must own this callback and the fixed
stop/start/check callbacks. It must never obtain a callback from device
messages, script files in a release, configuration, or the web. Launch and
health callbacks must enforce finite deadlines; the PowerShell prototype has
no production supervisor, download, process control, or job endpoint wiring.
The test exercises a fresh inert child process, mismatched health,
replay, crash recovery, and unconfirmed stop from a temporary fixture.
