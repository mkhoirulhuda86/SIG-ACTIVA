# Trial balance: current-rule release readiness

This is a release design and offline test plan, not a Production deployment.
The October staging acceptance verifies the selected job's form, recalculation,
review, and downloadable workbook. It is not proof of other months or
Production publication. Retain the existing November Production workflow
until the new path passes its own gates.

## What is already general

- TB scopes and paired device reports use the exact company/year/month tuple.
  Additional periods require a rollout flag, recent authenticated device
  capability, and no future WIB month. The optional stage/canary allowlist is
  useful during release, not a recurring monthly deployment requirement.
- Effective stage/production master is filtered by period start. Keep stable
  Adib correspondences as permanent effective mappings only where their
  provenance establishes that; never copy local overrides or October entries
  to other months merely because a fixture passed.
- Keep existing review semantics: identical is Pass without a new version,
  changed data requires an explicit confirmation bound to the compared
  version, and a finalized period is not replaceable.

## What must change before broader Production

1. **General period/form admission.** Define an explicit production-safe
   capability for native capture plus form resume, keyed by the same exact
   scope and paired device. Today job enqueue sets form workflow only in
   staging; the two form policies also require the staging runtime and single
   canary period. Preserve isolation. Do not admit a new month until its
   actual installed adapter can capture it. Do not test or permit an
   unverified opening month in this rollout; preserve the finished-TB upload
   path. Generic date parsing alone does not qualify January.
2. **Native current-rule packages.** Keep the November legacy wrapper isolated.
   A new 2000 adapter must use scope-derived SAP variants, fiscal basis and
   template logic and accept only in-job optional adjustment. For 7000, the
   production wrapper presently wants a *prior* local month-bound DMO/GI
   approval just to advertise readiness. Separate capture capability from
   finalized inputs: capture the actual current-period source, then allow
   positive DMO for each active material and an explicit GI decision plus
   optional adjustment in the same authenticated job. Never propagate prior
   prices or GI corrections. Omit a price only if a generic, independently
   verified same-scope no-production-GI contract exists; otherwise fail closed.
   Do not broaden the exact October verifier, VBS selector, renderer or
   trusted package simply by changing an environment flag.
3. **Archive and publication identity.** Maintain distinct digests for
   original SAP capture, base assembled workbook, adjusted final workbook,
   signed form, and approved effective mapping. The current Production
   publisher verifies the packet from the persisted plan with
   workbookRevision source or archive SHA. A form-adjusted packet is computed
   from the base workbook, with job adjustments in the signed form, while the
   archive may be a different XLSX. Add explicit form-aware verification
   against the signed inputs, effective plan, live baseline, base/adjusted
   workbook digests and actual immutable archive. Keep plain November
   publication unchanged. Introduce dedicated backend-only migrations for
   form controls and smoke-test DB role/RLS separately; never expose RPCs to
   browser roles and do not bring staging access, bypasses or pilot storage
   into Production.
4. **Release in one controlled batch.** Test the supported company/period
   pairs in Preview. Keep experimental explanations/journal evidence out.
   Switch on a narrow Production canary only after readiness; verify the
   deployed selector, eligible paired agent, current-rule full download, and
   absence of unintended publication/overwrite. Expand based on proven
   capabilities, not per-month environment edits. Disable the new flag if
   controls regress; do not undo accepted user data.

## Minimum local release tests

- Typed capability: valid previous/current WIB periods, future, unverified
  opening month, malformed/expired/wrong-device scopes, old workers confined
  to verified legacy dates, and scope change across January/December without
  a live January trial. A worker without matching form capability must not
  claim a form job even if it can claim ordinary TB work.
- Same job: both companies through capture, authorized form, fresh lease and
  REVIEW; swap company/month/job/device, mutate native inputs or snapshot,
  concurrent submit, stale lease, active 7000 with missing DMO, absent GI
  choice, and attempts to reuse the October omission evidence in another
  scope. Simulated fixtures and Preview jobs cannot publish.
- Master and Excel: period-effective mapping changes, inactive/ambiguous
  mapping rejection, exact totals/group/subgroup/GL to current-rule reference,
  fixed approved category adjustment, source/output digest separation,
  intact formulas and workbook structure, exact download identity. Compare to
  legacy manual workbook differences without silently applying legacy totals.
- Publish transaction: compare active rows, auto-pass identical, reject stale
  confirmation, enforce locked periods, archive the proper Excel, prove
  distinct job/source/base/final commitments and no duplicate publication.
  Assert that Stage review remains read-only relative to official periods.

## Do not promote

The one-shot partial/full capture recovery, retry-only form routes,
materialize-only archive work, old/new master digest pins, and October-specific
no-GI/diagnostic assets are staging evidence and troubleshooting tools, not
reusable workflow phases. Revoke temporary capability/override settings after
archive retention is verified; preserve original job audit history. Keep
current-rule integration separate from any SAP evidence for fluctuation
explanations.

### Executable publication regression

Run `node --test ops/tb7000-form-pilot/current-rule-publication.test.mjs` to
exercise legacy no-form acceptance, staging denial, and new form-adjusted
publication paths for both companies. This invokes the actual acceptance
function with local transaction fixtures and independent packet and archive
identity assertions; no hosted database or SAP is used.

| Identity | 2000 adjustment-only form | 7000 DMO/GI form |
|---|---|---|
| Form source commitment | SHA of preserved native base workbook | SHA of exact captured KOB1, backed by the native capture proof |
| Compact packet source | SHA of native base workbook | SHA of assembled base workbook; distinct from KOB1 |
| Downloadable XLSX | SHA of adjusted output if adjustment exists, otherwise base | SHA of adjusted output if adjustment exists, otherwise base |
| Persistent master adjustment | Pre-form live baseline SHA | Pre-form live baseline SHA |
| Compact packet adjustment | SHA over approved applied list, including the signed job adjustment | SHA over approved applied list, including the signed job adjustment |

Store explicit immutable base/final commitments under the authenticated
lease at archive preparation/completion. On publication validate the original
form scope/authorization/digest and its linked source independently, check
the current persistent baseline, then reconstruct the effective admission
plan using the signed applied adjustments. Verify the packet against the
base workbook SHA and effective plan, and verify the separately scoped signed
download/archival object against the final SHA. Never rederive a missing base
digest from a final archive or accept browser-supplied replacement identities.
The local fix now stores and checks the form artifact tuple through archive
preparation, compact review and publication. Changed digests, stored form
mutation, missing archive, wrong scope, changed baseline and temporary Preview
recovery records fail closed. Existing no-form acceptance and the staging
publication deny remain unchanged. Before enabling the new form policy, also
verify actual current-rule previews and the unchanged closed-period,
confirmation and replay gates with the selected scoped backend role.
