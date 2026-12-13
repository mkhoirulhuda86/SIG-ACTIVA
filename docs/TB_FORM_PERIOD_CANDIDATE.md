# Same-job form: additional staging period candidate

This is a code candidate, not a Production release or evidence of a live SAP run.
The exact staging month is typed `YYYY-MM`, defaults to the existing pilot
when unset, and excludes January in this acceptance cycle. Existing
authenticated pairing, separate staging database/archive, and same-period
master selection remain required. The current approved Production behavior
is not broadened.

A new paired worker reports supported extraction scopes in
`tbSupportedPeriods` and same-job form support in
`tbFormResumeSupportedPeriods` (company, fiscal year, fiscal period).
A scope must be in both lists for the 7000 staged form. An older form worker
is eligible only for the original pilot. The 2000 route does not use coal
form capability and retains its separate report/workbook rules.

After a read-only capture, the original job pauses without holding the SAP
lease. The authorized requester submits both DMO prices, GI choice and
references for the same capture hash. The normal form incorporates existing
approved category/subgroup adjustments from the exact period and does not
force a dummy adjustment; the original simulation remains isolated to the
legacy pilot. Checkpoint SQL is a staging candidate only and verifies its
typed protected plan before pause/resume. Resume preserves the same job and
reuses the captured evidence. Review and private workbook delivery retain
the existing identity and input digest checks.

No staging apply or Production change is implied. Before approval, select
an authorized historical period for each company, verify scope-bound source
headers and mandatory materials on Windows, confirm edits through the
authenticated UI, and independently reconcile the downloaded Excel. Do not
substitute previous-month values or infer zero when evidence is incomplete.

The generalized staged form offers one optional signed adjustment under an
active mapped group/subgroup. It is attached to the same immutable input
snapshot and read-only capture; it is not an edit to the accounting master or
a posting. Calculated and residual rows cannot be selected. The workbook
provenance distinguishes job-entered input from the legacy simulation.

## Handoff checklist

- The app candidate includes the staging DB and session isolation, queue and
  checkpoint SQL, form and recovery endpoints, and isolated workbook signing
  and verification. Apply the staging SQL only after review and only to the
  isolated staging database. The ordinary schema-migration entry point does
  not install the pilot SQL under `ops/tb7000-form-pilot/`.
- The paired Windows distribution is a separate dependency: it must publish
  exact form capability, capture before pricing, persist the original evidence,
  validate the form digest on resume, apply the form adjustment to the Excel
  and summary, and route to the staging archive. A server build alone cannot
  test those behaviors.
- Independent same-period native evidence resolved an inactive material in
  the original pilot. Absence of KOB1 alone is not proof of inactivity. Without an
  authenticated attestation bound to the job, fiscal scope, capture digest
  and independent same-period evidence, both positive prices are required.
  Do not enter a fictitious price to proceed.
- The Windows evidence is not a completed browser-to-SAP-to-Excel run.
  Download, formulas, totals and authenticated review must still be verified
  through the actual staging interface; Production is not activated here.

### Optional inactive DMO: companion worker contract (not live-verified)

The capability is off without an approved collector digest configured in
isolated staging. The paired device may send `dmoInactivity` only with its
authenticated, unexpired `captureForForm` lease, as below. The browser cannot
set or remove this evidence. Omit it to preserve the two-price workflow.

- Object: `protocol:1`, `jobId`, exact `scope`, `sourceSha256`,
  `collectorSha256`, `kob1Sha256`, `m1Sha256`, and one or two `materials`.
- KOB1 digest must equal the already captured native source digest. M1 and
  collector digests are distinct. Each entry names one configured material
  and reports `kob1DetailRows:0`, `m1ExplicitRows` as a positive bounded
  integer, and `m1NonzeroRows:0`. Explicit M1 evidence must cover the exact
  report selection (including all required plants/valuations) and contain
  actual zero quantity and value fields. Blank/missing/unreadable rows,
  opposing nonzero amounts whose net is zero, ambiguous mapping, a report
  error, or mismatched dates cannot attest inactivity.
- On resume, recompute the canonical form digest, hash the installed
  collector and native staged source bytes again, reparse exact report
  selection and the zero invariant, and compare the entire reconstructed
  evidence. Only then omit the attested material from pricing and echo
  `dmoInactivityVerifiedSha256` equal to `inputsSha256` on workbook prepare
  and completion. Never recover from a mismatch using substituted inputs.
- The server binds the evidence to the capture in the same lease transaction,
  verifies the form against it and requires the worker acknowledgment before
  accepting the workbook. Use `dmo-inactivity-upgrade.sql` for existing
  isolated staging installations; a fresh pilot install uses the updated
  checkpoint SQL. No query or migration was executed against a live database.
- On polling, report `dmoCollectorSha256` equal to the local verified
  collector version. An older worker or one with a different digest cannot
  claim a form-resume job containing the attestation.
