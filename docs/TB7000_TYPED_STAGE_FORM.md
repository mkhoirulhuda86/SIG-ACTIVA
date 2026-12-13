# Typed TB7000 staged form handoff

This candidate changes neither Production nor the existing October staged
routine. Code handles typed company, fiscal year and month, not a list of
business months. Choose a single approved staging period in that deployment's
policy; September is just the first selected canary. Another proven regular
month such as March, April or June requires its applicable data/master and a
capable paired worker, not a code edit.

## Stage policy, off by default

In the isolated Preview only, enable the existing staging archive/multi-period
settings, exact canary month, exact company/period allowlist, ordinary TB7000
form/material master and `COST_TB7000_SCOPED_FORM_STAGING_ENABLED=true`. The
existing October deployment leaves that last setting absent. Browser roles
receive no database privileges. For a newly selected period, verify its Stage
period slot, effective mapping snapshot and same scope RLS under the same
approved actor/paired device. Prepare additively. No Production archive
credentials or temporary October recovery/simulation flags are used.

Manually install `ops/tb7000-form-pilot/scoped-form-checkpoint.sql` only on the
verified Stage host after verifying its read-only dry-run and role metadata.
The new PostgreSQL function names are separate; both are SECURITY INVOKER,
only executable by the scoped staging database role, and still evaluated
against that role's existing RLS. No old function, grant, index, status or
financial data is overwritten. During the capture checkpoint the live lease
is consumed by the original job. Form resume keeps the original job and
capture and is limited to the original authorized approver/requester;
the queue issues a fresh lease.

## Native worker contract

- Advertise `tb7000ScopedFormCapable:true` with the exact
  `tbSupportedPeriods` and `tbFormResumeSupportedPeriods` in authenticated
  polling, capture, archive preparation and completion as applicable. A legacy
  worker cannot claim a scoped job; wrong forms are not mixed across lanes.
- The worker takes the chosen scope as input. For each SAP source, derive and
  verify actual native fiscal-year/month, report/selection support and, where
  relevant, the exact Gregorian inclusive posting range. In the CAPTURE
  `tb7000CapturePeriod:{postingFrom,postingTo}`, echo only the read-back native
  selection bounds. The app and PostgreSQL independently derive these bounds;
  the dates alone are not a substitute for full native capture/manifest
  verification. Use scope-specific paths and immutable source digests.
- Ordinary scoped processing captures first and collects positive DMO prices
  for both active materials and an explicit GI correction decision after
  capture. The generic lane cannot use October-specific omission evidence,
  simulation, prior-period approvals/prices, or an unverified empty source.
  A scope-independent authenticated omission proof is future work, not a
  shortcut. Preserve adjustments, source/pack/archive digests and formulas
  through signed-download review.
- Do not ship the current October-only worker profile as a general worker.
  Parameterize and offline-check native profile, transaction date variants,
  previous-period figures, workbook captions/tabs and materialization form
  verification. Only advertise a scope once its required SAP/Excel toolchain
  and native selectors are verifiable.

The low-level calendar accepts January and computes leap years without a
third-party timezone conversion. This does not certify the accounting source
for January. The Stage canary's live admission still intentionally excludes
January pending proof of fiscal-year opening baseline and prior-year closing
comparators in SAP and the reference workbook. Test those semantics in
fixtures before ever authorizing an opening-month run; no live January test
is part of this effort.

Synthetic SQL tests cover March, April, June, September, October, leap and
common February, and January calendar bounds without invoking SAP. The
tests also deny malformed/wrong scope, wrong owner/lease, an omitted price,
replay, old worker crossover, no-RLS permissions and non-Stage activation.

## Optional trusted native Medium GI omission

Ordinary two-price inputs remain the default. This alternative means no GI to
production orders for the exact Medium scope; it does not mean the material
has no stock movement, and does not enter a fake zero quantity. It is blocked
unless the approved typed Preview has an explicit canary and all four private
settings:

- `COST_TB7000_SCOPED_NO_PRODUCTION_GI_ENABLED=true`
- `COST_TB7000_SCOPED_NO_PRODUCTION_GI_COLLECTOR_SHA256`
- `COST_TB7000_SCOPED_NO_PRODUCTION_GI_MATERIAL` (exact configured Medium,
  second in the installed Low/Medium form-material list)
- `COST_TB7000_SCOPED_NO_PRODUCTION_GI_PLANT`

On the verified Stage host, install the separate scoped form SQL first, then
the `scoped-form-no-gi-upgrade.sql` upgrade. The latter changes only the new
scoped resume function, retains its existing invoker ACL and RLS, and never
alters the legacy October functions or grants new access. No browser input
can set inactivity or replace the trusted proof frozen on the original
capture job/device/current lease. An omission supports only the one remaining
positive price and no GI deduction. Without frozen proof the ordinary two
prices are required. Unknown/missing/conflicting evidence stops the job.

The paired worker must use the independently pinned same-period native
collector/parser; advertise `tb7000ScopedNoProductionGiCapable:true` with
the ordinary scoped-form bit, exact support tuple and `dmoCollectorSha256`.
At authenticated capture pass the exact full `dmoNoProductionGi` receipt
(original KOB1 and completed MB51 all-movements export, explicit independent
monetary M1 corroboration, row-level material/plant/date/classification,
no 261 or 262). Verification at prepare/complete requires the same
capability/pin and `dmoNoProductionGiVerifiedSha256` equal to the signed form
digest after a fresh independent local reparse of original files. The server
does not infer proof from a blank, zero net sum, screenshot, later month's
data, or a different lease. The worker, native scope, forms and archive
must still be verified together in the selected Stage canary before use.
