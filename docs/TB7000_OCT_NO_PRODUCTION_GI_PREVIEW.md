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
