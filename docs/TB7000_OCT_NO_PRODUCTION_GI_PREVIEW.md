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

The exact full-checkpoint recovery took a fresh same-job lease and skipped
all previously verified reports. It reached MB51's selection screen; the
strict scope guard stopped before report execution and restored SAP Easy
Access. A later selector-only diagnosis identified an inherited order value
in AUFNR-LOW. It was not a missing financial result. The finished recovery
attempt did not open the form or produce an Excel archive, and its one-shot
recovery record must not be reset. A corrected collector must show that the
order constraint is absent without changing a saved variant, then validate
the complete intended native export before another end-to-end request.

A focused V25 SAP check then passed selector validation and native export
without changing or saving a variant. It cleared the inherited transient
AUFNR-LOW value on the selection screen and verified it stayed clear before
running the report. The bounded export reconciled seven rows: three type 101,
two type 102, and two type 311; no type 261 or 262 appeared. This verifies only
that exact MB51 scope. The fresh full V25 staging job, form handoff, and
downloadable Excel still need end-to-end verification.

A separate Preview-only one-shot form retry is for a fresh-capture October
job that already received the genuine same-job input form and failed in
assembly before producing an archive. It does not retry capture or accept
replacement prices, adjustments, master data, evidence or workbook bytes.
The operator pins the exact job, source digest and canonical form digest with
the `COST_TB7000_FORM_RETRY_*` settings. Only the original requester with
PREPARE access can request retry; a paired worker explicitly advertising the
retry contract can claim the original job with a fresh lease. The worker
must independently revalidate the retained native proof and original form
before running the fixed assembler without SAP.

The retry request must be made within two hours of the original failure,
independent of the overall project access window. The retry-only worker poll
can claim only the exact marked job and does not advertise SAP readiness.

## V25 form and same-job assembly acceptance

A clean staging job passed every selected native SAP report, supplied the
verified MB51 no-production-GI evidence, accepted the approved Low DMO and
HPP adjustment, and was reclaimed in FORM_RESUME under the same ID. Assembly
stopped before an Excel archive was created because the PASAR debit planner
did not route two nonzero G/L accounts to their existing R1 detail rows.
An isolated replay against copies of the exact SAP and form bytes restored
the dynamic debit routing and passed the native validator and Excel calculation.
This replay was not a signed application download.

The October R1 totals include historical manual formula literals and paired
reclassifications. The legacy CKM3N Solar addition is not substituted for
the current FBL3N Solar rule. A signed adjustment already reflected in R1
must be applied once to the native base, not subtracted a second time from
the comparison target. Compare the workbook to the unshifted R1, identify
historical inputs separately, and do not infer detail-level or all-period
acceptance from aggregate agreement.

The narrowly scoped staging form retry keeps the original approved inputs,
native capture, and job ID. It claims only the exact job for offline
calculation, does not call SAP, and is limited to the original failure
window. It verifies the final application archive independently of local
recalculation and cannot approve or publish the result.

An independent Preview-only materialization continuation exists when the
one-shot form retry already produced a locally verified base workbook, but
compact processing failed before preparing an archive. Its operator pins the
prior master mapping digest, approved additive mapping digest and exact base
workbook bytes. It preserves the earlier retry, signed form (including the
adjustment baseline), source receipts, period ID and all existing mappings.
The operation accepts no replacement body, never executes SAP, and only an
explicitly opted-in, paired offline worker can lease it. The same two-hour
window applies at the request and queue claim; the archive endpoint binds
the local authenticated base workbook digest in addition to the signed form.
The original job compact plan stays untouched in storage. The server derives
and validates the same live additive overlay at claim, archive preparation,
and completion; no write grant to the original plan is needed.

The offline materializer, using retained native inputs and the approved staged
mapping members, produced a revised 20-sheet workbook and a complete packet.
A same-input control without the form adjustment confirmed that the revision
changes the company total by exactly the signed amount once. This is not a
verified remote archive. The offline comparator passed formula structure and
no-GI trace, and mapped the historical R1 differences to documented manual
entries and the obsolete Solar source rather than changing accounting rules.

QA also found twenty blank-denominator ratio errors in non-selected months
and two inherited broken references without consumers. They do not affect
selected October totals; they are separate release QA. Handle genuine blank
inputs explicitly and repair broken references only with proven ranges,
rather than masking them globally or setting missing amounts to zero.

### Actual staging outcome

The original October 7000 job completed from native SAP capture through its
signed form to a revised Excel archive in staging. After the assembly and
mapping fixes, the archive-only continuation used the same job ID and did
not call SAP or resubmit the form. The job reached REVIEW; the original
capture, form retry, and materialization audit were retained. The authenticated
SIG Activa workbook route returned the scoped staging archive, whose downloaded
bytes matched the registered digest and the independently compared revised
workbook. The temporary access was revoked after verification. Nothing was
approved for publication, deployed to Production, or merged to main.

The revised HPP subtotal ties to the historical October R1 after one H01
adjustment. The tested DERIV and ADUM views also tie. Other GHoPO amounts differ
from the historical file by the documented manual literals, reclasses, and
different Solar source. The current rule remains FBL3N, with no historical
CKM3N amount silently added. Do not claim exact R1 detail parity or cross-period
production readiness from this canary. Next: verify reusable templates and
typed period/company capture-form support without any one-off recovery
configuration, then validate the actual operator path before release.
