# October TB 7000: no production GI evidence

This isolated Preview option concerns GI to production orders only. It
does not assert inactive stock, no stock movements, or a zero for missing
worksheet cells. Existing generic inactivity and simulation modes do not
share this contract. No production changes or live proof are implied.

The option is off unless the exact October 2026 company 7000 Preview form
and trusted collector are already configured and the preview-only
`COST_TB7000_NO_PRODUCTION_GI_PREVIEW_ENABLED` flag and exact approved
`COST_TB7000_NO_PRODUCTION_GI_MATERIAL` are supplied. For an existing isolated
pilot, apply the narrow `ops/tb7000-form-pilot/no-production-gi-upgrade.sql`
before enabling. Do not apply that SQL to Production.

The approved worker advertises `tb7000NoProductionGiCapable:true`, its
pinned `dmoCollectorSha256` and exact typed form scope. Under the original
unexpired `SAP_LIVE` lease, submit `dmoNoProductionGi`: protocol, job/scope,
original KOB1 digest, separately pinned collector, M1 and MB51 digests,
exact material and plant, entire posting-month bounds, verified ALL movement
selection/completed native export, verified native row count, and per-row
digest/material/plant/date/movement classification. No amount or document ID
is sent. Source paths/receipts remain on the device.

The worker must verify MB51 selectors and native report success, reconcile
the native export count, require distinct native row fingerprints, and reject
any 261 or 262 movement even if quantities net to zero. Positive completed
row count is required for this version; blank responses or narrower
movement lists are not accepted. Independently verify original KOB1 has
no qualifying production detail for the material; use original scoped M1
only to corroborate explicit zero financial values, not quantities.

Only this material can omit DMO price. The other material keeps its positive
approved price. Do not apply a missing-material GI correction. On same-job
resume reparse all preserved native evidence and recompute original proof and
form hash before preparing and completing the workbook, then acknowledge
with `dmoNoProductionGiVerifiedSha256=inputsSha256`. No stock inactive label
or invented native quantity/value may be emitted.

## Actual October pilot: KOB1 export control and retry criteria

The first end-to-end run stopped at the M1 period readback before export. With
the October readback guard, the next run retained fresh native M1, M2, M4 STAT,
and FBL3N exports and the COOIS order scope. It reached native KOB1, but the
validator treated its last totals row as an unexpected G/L posting. The four
completed module receipts and original native files are retained on the paired
Windows device. These runs did not reach the form, download, or R1 comparison.

The original KOB1 export contains 20 Low detail lines plus one final control
row with no booking identity. A candidate validator accepted those untouched
bytes after reconciling the final quantity and currency controls with both the
detail and the native ALV sample. It rejected synthetic scope, count, footer,
amount, and order mismatches. The control is not a source transaction.
Treat this as an offline validation of actual captured evidence, not as a
completed live job or proof for Medium. CKM3N/MB51, the form, and the workbook
remain part of the acceptance run.

Reuse an existing failed job only if its original module receipts, source
hashes, order scope, nonce, and time window can be verified, and only through
a paired worker and staged recovery endpoint. The mere presence of a Preview
route does not mean that the scoped recovery function is installed or the
installed worker supports recovery. If recovery is unavailable, keep failed
history and run one corrected clean staging job; do not replay partial output
as an actual capture. Production is unchanged.

### Follow-up: live footer fix and the missing MB51 step

A clean controlled retry passed the KOB1 validator against a fresh SAP export,
completed CLINKER, and saved the complete native checkpoint. The pinned
checkpoint verifier independently accepted those retained bytes. The worker
failed before saving a native MB51 report; neither the pricing form nor a
workbook was produced. This does not prove the UI used by MB51 was ready
after the previous transaction. Preserve the checkpoint and use the exact
staging-only full-checkpoint recovery contract rather than replaying verified
reports. Log sanitized control-stage outcomes so the next failure can be
localized without printing lines, document identifiers or tokens.
