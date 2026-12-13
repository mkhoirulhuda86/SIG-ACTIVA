# SAP trial balance — delivery and acceptance

## Goal
Reproduce the validated Adib workbook workflow in SIG Activa. The operator selects a company code (2000 or 7000) and fiscal period. The paired Windows Desktop Agent runs the approved SAP reports, performs the heavy processing, and returns the result. SIG Activa presents the relevant period-bound inputs and a complete downloadable Excel file. Do not require spreadsheet edits or separate script launches as part of normal use.

## Acceptance criteria
| # | Required evidence | Status |
|---|---|---|
| 1 | An authorized user can choose either company and a valid fiscal period in SIG Activa; supported past period is not baked into the engine; missing mapping and unsupported period produce a specific message. | Open: limited staging path only. |
| 2 | A single job navigates real SAP read-only through the paired agent, validates posting dates and fiscal report headers, persists verified captures, and handles a recoverable failure without silently exporting stale data. | Partial: original staging job stopped before completion. Its isolated PC continuation completed the missing SAP-only steps; the combined evidence is not a successful same-job application run. |
| 3 | Manual adjustments apply by category and subgroup. For company 7000, DMO/GI inputs appear after capture and bind to the job/period, rather than requiring a file before SAP starts. Recalculation does not repeat extraction. | Partial: synthetic price variation recalculated live Excel on real SAP inputs for 7000; adjustments and actual SIG Activa form-to-workbook still open. TB 2000 has offline adjustment contract only. |
| 4 | Download from SIG Activa after adjustment. Independently reconcile tabs, formula cells, cached amounts and grouping totals with approved native evidence and validated Adib reference, accounting for documented adjustments. | Open. |
| 5 | No change to the active period on an identical result; changed results require the established confirmation; completed archives remain traceable. No SAP posting and no sensitive workbook values in source control. | Acceptance pending. |

## Decisions
- Keep production and staging separated in the existing deployment setup. Use pairing and one SAP worker, never competing workers.
- Treat January opening comparators as a distinct fiscal case. Prior decision is not to execute a January live test in this cycle, not to hardcode November as the general solution.
- Retain approved formulas and permanent equivalences from Adib. Strip historic worksheet inputs, return exact period evidence, and never silently zero-fill missing SAP data.
- Use an offline price/adjustment assumption only for explicit simulations. Real live-input acceptance is recorded separately.
- Diagnose local script completion first if that saves repeating expensive extracts; a local Excel does not replace a complete SIG Activa UI acceptance test.
- Bundle validated changes in a single preview batch. Do not merge to Production at this checkpoint.

## Test log
- Verified native base TB and cost-center reports through the actual staging agent. GL export evidence validates; an ordinary Save As interaction was required for one export, so unattended export is not yet proven.
- The last integrated pilot stopped before KOB1 because its local runtime path was absent. The required installed dependencies are now checked during startup in the staged candidate; do not claim the change passed a new live job until verified.
- Repository-side offline coverage validates fiscal scope, original job evidence, form bindings and controlled retry. The first terminal job has not been reopened.
- Native continuation on an isolated PC is the immediate test. Confirm the local result, then run a separate SIG Activa end-to-end acceptance from `Tarik SAP` to download. Record any unsupported CKM3N classification with source evidence instead of treating it as zero.

## Reporting
Each test record must specify company/period, environment, live versus synthetic, which entry point was used, final workbook reconciliation, unresolved errors, and the next action. Report no confidential filesystem paths, SAP data, raw values, credentials or transient identifiers here.

### Current PC continuation
- Live KOB1: verified exact October selections and extracted 20 classified detail rows. The Low Calory GL has valid activity. Medium Calory inactivity was independently verified for that exact scope: absent in KOB1, zero in same-period native TB, and consistent with the Adib October references. Missing prices remain blocked outside such a scope.
- Live CKM3N evidence passed independently. The production worker was restored and was ready afterward. No SAP data was written.
- Actual SAP / local processing (7000, October): exact native Low Calory quantities and amounts tied to independent Adib snapshots. October PASAR layout had a static list missing two accounts; October WHRPG used a different column layout. Preserve internal allocations in the report control but exclude them from WHRPG operating cost as in Adib. The isolated Windows workbook recalculated and passed the native workbook validator.
- Simulation, not official input: two different Low Calory prices, recalculated in Excel on the same real capture, moved the expected paired GHoPO coal and other-fuel rows by equal and opposite amounts; the sheet layout was unchanged. The Medium price was not fabricated. No claim of official October pricing or final R1 equality from this simulation.
- Local Desktop Engine then blocked on incomplete source-specific mappings. Compare residuals to Adib instead of inventing a category: source-level ADUM and production mappings are supported by Adib; quarry consumption with no category remains in TB but does not contribute to the cost subtotal. Validate rules against the same capture before writing any shared mapping. Existing comparison snapshots predate the October ADUM fix, so compare each difference to native evidence rather than declaring whole-workbook equality against them.
- Next engine blocker: the local simulation has IDR/ton, while the portable coal parser requires USD and exchange-rate cells. Support the approved post-capture input without hardcoded old rates or synthetic prices presented as official data. Keep inactive material rules bound to verified native evidence. Then check the adjustment's effect on the native presentation sheet and reconciled totals.

### Staged application and TB 2000
- Clean 7000 app handoff was rebuilt locally with server routes, exact fiscal capability, same-job form, staging isolation, archive and ops SQL dependencies. Verified TypeScript, 463 app tests and 12 local checkpoint/archive tests. No live deployment or database change from this handoff.
- 2000: 458 offline suite checks and 11 focused release/workbook checks on the shared candidate; historical November evidence is separate. Native October extraction was local only. A five-test adjustment-only envelope binds the original job and rejects DMO/GI for 2000. No native TB 2000 edit or live form-to-download verification yet. The present revised workbook helper preserving a Penyesuaian summary is not sufficient if native totals stay unchanged.
- Release gate remains open. Once the Windows engine and application contracts agree, stage one UI-originated end-to-end job per required company/period: select period/device → real SAP → processed draft → form (7000: DMO and adjustment; 2000: adjustment) → recalculated full Excel download. Verify history/identical handling and no new SAP pull during form resume. Do not run January live in this cycle or publish production changes under this checkpoint.

### Second checkpoint: native revision proved locally
- Actual SAP input with simulated form values (not a live form submission): the isolated 7000 portable engine completed for baseline and adjusted cases. Scoped Adib mapping evidence resolved three missing includes and one intentional production exclusion; the latter remains in raw TB. These were local overlays only, never written to staging or production master data.
- Recalculated Excel verified paired DMO price effects in GHoPO and a subgroup adjustment flowing exactly into the original Bahan Baku and HPP subtotals. ADUM, PASAR and unaffected source cells retained their values. Adjustment introduced no new errors; the first full scan exposed 17 existing template errors. A subsequent controlled cleanup on a test copy removed those errors without moving the tested totals: 15 ratios return blank only for a zero denominator, and two orphaned reference formulas are removed. No blanket IFERROR and no old numeric inputs substituted.
- TB 2000 native revision passed offline tests with a real Adib workbook and a hypothetical adjustment: CS SIG native subgroup/subtotal/total/control formulas retain their original calculation and include the marked revision input. The raw sources stayed unchanged. This is not a live TB 2000 SAP or form acceptance.
- Server-side separate checkpoints cover trusted inactive-DMO evidence for 7000 and adjustment-only 2000 capability. Both are staged candidates, not active. For the 7000 flow, the live collector cannot assert quantity/valuation absence from a report that provides value only. Keep this opt-in disabled until the staged worker verifies evidence as agreed. Local October simulation with native KOB1/M1 is a separate, narrower proof.
- Remaining live gate: the paired staging worker and application must advertise the same exact tested fiscal scope, capture provenance, and form protocol. Run one job per company from the real SIG Activa UI, record resulting workbook and archived version from that same job, then compare to the native inputs and Adib control totals. No merge, staging-write, or change to production from this checkpoint.

### Staging preflight: prepare without active jobs
- Verified the existing Vercel Preview branch still uses its branch-scoped staging connection, paired device and private staging archive; no project change and no credential readback. The current deployment remains unchanged.
- The established staging role, queue constraint, and index already support the paused state. Installed only the additive TB 2000 hold and resume routines in the staging database. Verified both execute as invoker, only the existing scoped server role can execute them among application roles, and no active test jobs were created. Production database was not changed.
- A controlled local database test confirmed a paired device cannot claim a second TB job while one is running, but can take an eligible queued job while the first is explicitly waiting for the operator's form. Same-job resume, client deny checks and scope tests passed.
- The staged Windows runner validates the executable pin as well as its small launcher before work. The TB 2000 test dispatcher must still pass its Windows preflight and pair with the new Preview deployment; the 7000 candidate must separately prove its capture/material evidence before being enabled. Neither company is marked end-to-end complete.
