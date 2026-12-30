# Shared SAP session readiness and reservation (candidate; not a release)

## User workflow

1. A heartbeat is read-only: verify the configured SAP identity, logged-in session, GUI
   scripting capability and an idle, modal-free source. A non-home transaction is **not**
   a login failure. Do not create a window at heartbeat time.
2. An existing Desktop Agent job or reservation owns the worker mutex. A job is not
   claimed until the worker has acquired and verified one exact SAP executor.
   The tested Settlement selector reuses a verified active idle home window, or calls
   CreateSession on a verified source to open a separate home window. Never navigate
   or close the user's original non-home window.
3. HPP and TB receive the full reserved COM session ID and matching local SAP profile
   via child process environment. They revalidate it before work. A safe pre-extraction
   failure defers the lease (exit 75). An unavailable session left before claim leaves
   the job queued. Busy/modal/capacity reasons are not posting outcomes.
4. HPP uses COOIS on the primary and CKM3N on at most two executors, one owned
   auxiliary only. TB2000 and TB7000 run every SAP stage on the primary. Financial
   equations, report validation, period bindings and source-workbook pins are retained.
   Existing TB workbook revisions may be claimed without a SAP session via revisionOnly;
   the server must not return a SAP-live extraction to that request.
5. Drain read-only child workers; close only an owned idle home session. The reservation
   broker has a separate process mutex to protect against overlap after parent failure.
   No posting retry and no alteration to Settlement Actual authorization, Test Run or
   posting/result logic. A silent CreateSession timeout on unchanged inventory waits for
   a later poll, while an ambiguous inventory or unresolved cleanup blocks acquisition.
6. The updater remains queue-driven and does not inspect the SAP screen. Do not begin a
   replacement while a local reservation broker is still active. No new scheduler.

## Current PC readiness and rollout prerequisites

Read-only comparison on the same live non-home SAP screen: the old gate returned
SAP_NOT_IDLE; the revised gate returned SAP_READY. The live pre-claim reservation
could **not** yet open a new window on that original transaction: CreateSession did
not produce a new session even with an extended observation window; a controlled
press of the SAP GUI toolbar's verified Create New Session button also produced no
new session. All original session inventories were unchanged; no SAP extraction,
posting, queue claim or output upload took place in these trials. Do not label that
condition as a confirmed SAP session-limit refusal, since no definite reason was
observed. Complete live HPP and both TB non-posting pilots, including native-dialog
ownership and output reconciliation, before release.

TB currently has two installation prerequisites: the old configured Node executable
points at a version-specific desktop application runtime which may no longer exist,
and the private GHoPO root must be explicitly provisioned. The existing signed
permanent installer includes an approved portable Node; on the pilot PC its package
signature, package digest and Node file digest were independently verified. Prepare
stable signed portable runtime custody, verify the private GHoPO source pins,
and update the exact local TB configuration and its catalog digest only with the
authorized deployment. Do not infer a path, disable a pin, or publish private data.
TB capability is evaluated independently per company; absent private inputs should
not disable an unrelated runner. Fresh installers require the GHoPO approved input
lock and a stable signed portable Node path.

## OTA/installer compatibility

The complete shared-session-v3 business package contains only the explicit
`ota/shared-session-files.json` source paths. The trusted publisher verifies the
immutable main commit and exact ZIP, and the worker hashes every companion before
starting. A complete v3 package and signed schema 3 targetFiles delta are mandatory;
unknown or partial paths are rejected. Existing v1/v2 verifier compatibility is
preserved. The local 1.0.14 verifier cannot accept the new paths until an approved
**separately signed maintenance** of the verifier, delta validators and their
trusted list is performed. Keep the installed slot and runtime backup, verify the
prior protected hashes and identity, and roll back on failure. Synchronize the
installed panel/readiness helper from the same reviewed source at maintenance time.
The manual private publisher must use the reviewed v3 artifact validator. Do not
publish a v3 catalog to legacy clients before the verifier migration. The permanent
legacy installer remains authorized; the bootstrap endpoint does not offer an
unsupported v3 ZIP to that installer. New complete v3 installers may have their own
signed permanent authorization without removing the prior durable seed.

No business data, credentials, existing SAP variants, database rows or SAP
transactions are changed by this code review. No dependencies added. Do not merge,
sign, publish or activate this candidate until the user reviews the test evidence,
CI is green, the exact signed maintenance and rollback path is approved, and live
read-only pilots pass. An unexplained local execution denial on the OTA fixture
requires investigation; preserve the checked-in fixture and use standard CI as the
required independent test. No antivirus settings or exclusions may be changed.

## Verification checklist

- Settlement tests, shared broker tests, Windows worker mock and HPP and TB fake-COM
  unit tests.
- OTA v1/v2 and complete v3 manifest/delta fixtures, incomplete/tampered paths
  rejected, prior slot restores, exact source hash candidate build, Windows
  disposable first-install fixture, legacy bootstrap compatibility.
- All PowerShell syntax and VBS parser tests, security CI, TypeScript/build,
  dependency audit, no new source of credentials or production data.
- Live gate + reserved isolated session with the original non-home TCode retained;
  HPP output parity, TB2000 workbook reconciliation, TB7000 workbook reconciliation
  and exact native HWND owner-chain; no posting or upload.
- UX Pro Max master and quick reference reviewed; query "waiting status error feedback"
  returned explicit feedback and error-recovery guidance. Keep existing UI style;
  status describes waiting and retry, never an unnecessary instruction to return SAP
  to Easy Access.

## Stay Online (restored in candidate)

The installed 1.0.14 OTA worker has no Stay Online pulse despite the ON tray
preference; the older runtime worker had a five-minute timer gated by sole-session
Easy Access. That explained the observed timeout, and a fresh login immediately
restored CreateSession. Restore the existing opt-in five-minute pulse within the
normal worker loop only when no queued job, no active local broker, and SAP has a
verified idle source. Work may be on another TCode: use the reserved isolated
executor, open only the FBL3N selection screen (never Execute), wait Ready, return
to Easy Access, and close only an owned home session. Verify preference immediately
before the pulse. Actual successful server interaction and completed cleanup update
last-success telemetry; a failed pulse or reservation leaves jobs queued and keeps
the status waiting instead of relying on stale GUI idle properties. No SAP timeout
parameter or IT security setting is changed, no automatic credential submission or
new Windows scheduler is added. Server-defined timeouts or forced logoff can still
occur; a timed-out session is not treated as a confirmed usable server connection.

## Repeat pilot after fresh SAP login

The owner identified a timed-out SAP connection with a logout notification still
blocking the client. After a fresh login, the unchanged pre-claim selector
created a new verified session with the original FBL3N window untouched. Both
TB company binding preflights and TB7000 main-window handle revalidation passed.
The complete read-only November HPP entrypoint extracted 90 material/plant keys
and generated 127 valid output rows (37 authorized empty rows). Compared with
the prior historical source, 126 rows matched exactly; the only difference was
a delivered quantity already changed in the raw COOIS XML (same COGM, material
key, unit and order count). No formula change, upload or SAP posting. The
original SAP session inventory was restored. The restored Stay Online pulse
completed an actual verified FBL3N selection/return and release in 4.1 seconds
with the original FBL3N session retained. Full TB workbook extraction and native
dialog ownership during export remain distinct release tests; binding alone is
not proof of completed extraction.

## Compact TB engine source synchronization

A full TB2000 native November pilot completed, including ADUM/PASAR/DRV scope
checks and workbook validation, and restored the original SAP session. Replaying
the historical approved compact master through the installed production engine
rejected two required sources on BOTH the fresh and previously successful historical
workbooks. The native Company 2000 sheets are CS SIG, Rincian Biaya, TB, cc_adm,
cc_psr, cc_drv and Control. Canonical registry must recognize the controlled 2000
CC PSR and CS SIG aliases; CC_PROD is optional for 2000 (ADUM/PASAR only) but
remains mandatory in 7000. Cached CS SIG audit positions and existing historical
SI control semantics are preserved; no fabricated production worksheet, amounts
or changed financial formula. The exact private compact-engine candidate is built
with the repo's pinned Node/pnpm/lock by a dedicated keyless CI workflow. Validate
its provenance and replay both actual workbooks with matching historical master
snapshots before signing; do not edit the installed bundle by hand. Its stable
Node/GHoPO prerequisites and verified engine digest must be part of the approved
maintenance/OTA rollout.
