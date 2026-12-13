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
