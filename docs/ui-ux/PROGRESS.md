# SIG Activa UI/UX Progress

This is the release tracker for the active SIG Activa UI/UX roadmap. Design
standards live in [design-system/MASTER.md](../../design-system/MASTER.md).

## Scope and baseline

- Repository: `mkhoirulhuda86/SIG-ACTIVA`; preserve corporate red, financial
  semantics, signed roles, existing features and current dependencies.
- Do not activate, add menu entries, develop or remove historical data for
  Rekonsiliasi in this program. RoU Tools is separate.
- Phase 0: [PR #65](https://github.com/mkhoirulhuda86/SIG-ACTIVA/pull/65) added the
  vendored UI/UX CLI, reference files and policy only. GitHub Actions did not
  run because the paths did not match the configured validation workflow.
  Preview passed; the merge `2ff64755e4e3dd2aba076fcccc0e8c376705e3d8` was
  verified READY and assigned to `sigactiva.vercel.app`.
- Exact CLI invocation passed:
  `python3 .agents/skills/ui-ux-pro-max/scripts/search.py "enterprise accounting dashboard" --design-system --variance 4 --motion 3 --density 7`.
  The selected guidance is a dense app shell with visible controls,
  filter → KPI → data table → detail hierarchy, keyboard focus, meaningful
  statuses and limited motion. OLED green/navy, external fonts, and added
  scroll animation were not adopted because they conflict with the existing
  identity and performance constraints. Targeted UX/chart/style/Next.js searches
  support data-dense readability, keyboard parity, reduced motion and a
  distinction between route-level failures and component refresh failures.
- Static baseline: Dashboard, Material, Fluktuasi OI/EXP, Balance Monitoring,
  Cost Structure & Fluktuasi, HPP, Prepaid, Accrual, Closing and Admin remain
  separate active flows. Reuse the existing sidebar, header and UI primitives.
  Accrual’s first read could previously report an error only to the console
  and place a failed request in the same UI as empty data; a refresh also
  replaced usable content with a loading overlay. Dashboard and Prepaid are
  candidates for a subsequent fetch-state audit.
- Authenticated production performance, mobile/landscape screenshots, and
  keyboard workflow baselines for the whole application are not yet measured.
  Do not infer the ≤10 s workflow target from a deploy or static check.

## Phase 1 lanes and release gates

| Lane | File ownership | Verification |
| --- | --- | --- |
| Workspace feedback and first Accrual read | Shared feedback block and read-state helper, root error/404, `app/monitoring-accrual/page.tsx`; this tracker and the shared feedback standard | Initial loading/error/empty distinct; same read on retry; existing data and filters retained on refresh error; no API or accounting changes. |
| Shell and navigation | Existing Sidebar/Header, global shell/layout styles, as assigned separately | Same role-protected destinations, responsive disclosure, focus, keyboard navigation and reduced motion; no new route or menu for Rekonsiliasi. |

Batch release work after ownership is reconciled. Require typecheck, applicable
lint, focused state/interaction rejection tests, build and preview. In preview
test 375 px and desktop, keyboard-visible focus, reduced motion, failed read
→ retry→success, genuine empty/filtered empty and permission boundaries.
Verify no duplicate reads or retry of a mutation; no raw exception details
or private records may be put into screenshots or test fixtures. Compare
authenticated timings versus the exact base using a representative staged
session when available. Treat previously passed financial parity, filters,
drill-down, exports, sensitive actions, and role authorization as regression
gates. Verify the exact deployment after any authorized merge and retain the
previous release as rollback reference.

### First integrated preview candidate

- Shell: document language is Indonesian; navigation controls have
  accessible names; the mobile panel and header disclosures handle
  Escape and return focus; the notification panel fits smaller viewports.
  Existing GSAP/Anime.js entry effects respect reduced motion; existing
  navigation and role gates are unchanged.
- Accrual: separate genuine empty results from request failure. A failed
  refresh shows a retry action while preserving the prior snapshot and
  filter state. The retry reads the same endpoint and never repeats a
  write action. Route error and safe 404 provide a recovery path.
- Combined local candidate: default Turbopack build (all 98 static
  generation steps) and TypeScript passed; 449 Cost Structure and 62
  HPP regression tests plus 2 request-state tests passed. Existing lint
  backlog in Accrual is unchanged; no new-file lint failures.
- Browser acceptance remains open. Shell keyboard/focus behavior,
  mobile width/overflow, real retry and comparative timing require
  preview/browser evidence. Successful compilation is not a measured
  runtime baseline or release authorization.

## Integrated workspace and report recovery candidate

- Dashboard: real pending Accrual and Prepaid counts lead to the existing
  modules. An actual zero is separate from an unavailable figure; failed
  refresh keeps a valid prior snapshot, but expired sessions clear it.
- Smart Navigation: role-filtered menu search, Ctrl/⌘+K, Escape and return
  focus; no new route, authorization rules, package or reconciliation menu.
- HPP: replace the full SVG hit-area outline with a compact keyboard focus
  marker; preserve touch selection and the COGM/Delivery Quantity tooltip.
- Material, OI/EXP Resume and Balance Executive: read-only retries on the
  exact requested context; do not mislabel old figures as a newly selected
  date/period or an unavailable snapshot as empty.
- Accrual and Prepaid: separate failed, stale, missing, and filtered results.
  Keep scope and filters on read retries; cover child period and detail reads.
- Before/after with local fixture data: navigation passed at 375 and 1440 px;
  Dashboard at 375, 768, 1024 and 1440 px; HPP at 390 px emulated touch and
  1440 px keyboard; reporting at 375 and 1440 px; monitoring at 375 px
  portrait, 812 px landscape and 1440 px. Read failure/retry expectations
  passed without writing a database. Mobile drawer initial-focus finding is
  tracked independently; do not assume the shell gate is closed.
- Representative authenticated verification, before/after performance vs
  the 10-second target, complete export/formula regression and production
  example checks are separate release gates. Local fixture results do not
  establish production performance or cover every subpage or in-use workflow.

### Consolidated gates for this candidate

- Mobile drawer initial focus fixed: 375 px keyboard smoke passed in both
  normal and reduced motion. Opening moves focus to Close; Escape restores
  the opener. Accrual read-only recovery still passes with the same 5 GETs.
- Admin/User Management and Desktop Agent web: real Chromium fixtures passed
  at 375 and 1280 px for read failure vs. empty, same-GET retry, stale displays,
  denied access, dialog focus and device filters. No Windows Agent/runtime
  change, permission change, or production write.
- Cost Structure & Fluktuasi: 375/1440 px fixture verifies unavailable vs.
  failed reads, exact comparison retry, stale export guard, keyboard
  period/row/drill-down navigation, two-decimal M and full Rupiah. No calculation
  or mapping edits.
- Integrated runtime tree passed default Turbopack build and TypeScript,
  98/98 static generation, using a loopback fixture DB URL. Scope: tested
  recovery and navigation changes; not a blanket validation of all active
  module workflows. Do not merge without representative authenticated checks,
  before/after timings, and a verified deployment/rollback plan.

## Follow-through: recovery on four additional surfaces

- **Proses Closing / Update Cycle SAP:** History and Master restore failed
  reads in the same scope. New selections cannot display older period
  responses. If a write has an uncertain outcome the interface points to
  History; it never reissues the write automatically.
- **Fluktuasi OI/EXP Overview and Detail:** Distinguish unavailable, stale,
  partial and denied responses. Read retries keep the selected period; the
  existing accounting math and permissions are unchanged.
- **HPP Data Management and SAP Sync:** Distinguish unavailable, empty and
  denied reads; retry in the same year. No agent command is retried
  automatically. This does not change the Desktop Agent or its scripts.
- **Balance Data Management:** Read recovery retains the applicable
  cursor and committed filter. Obsolete responses cannot cross tabs or
  periods; denied access clears the prior snapshot. No execution on a real
  ledger or import dataset was needed to check these UI states.

Implementation follows UI/UX Pro Max guidance for explicit feedback, dense
layout, stable focus, and reduced motion. Keep the existing SIG colors,
navigation structure, chart libraries, permissions and report definitions;
do not introduce new motion libraries or duplicate calculation paths.
The cited agent browser checks use mocked data. They do not establish the
production `<=10s` target, live export parity, or SAP job integrity.

Release stays gated on representative authenticated checks, role and export
parity, timing/IO evidence, and exact commit CI and deployment. Return the
Preview branch to its previous known-good commit by a reviewed revert if this
packet regresses. Production remains on its verified prior deployment; no
database changes are required.

Local follow-through checks: 449 accounting tests, 62 HPP tests and 3 OI
report-read tests passed. Existing HPP Review assertions remain intact;
the test harness now supplies the new read hook like the browser does.
Balance separately passed 21 existing regression tests and frozen-source
Chromium at 375 and 1440 px, including identical GET retry, stale response
isolation, 403 clearing, and valid empty states, with zero POSTs. Closing,
OI/EXP and HPP passed scoped Chromium fixture checks on mobile and/or
desktop as documented by each workstream. Live authenticated tests remain
separate.

## Dashboard follow-up: show work that needs attention

- Accrual review no longer flags records merely because more than half of
  the opening balance remains. The current Jakarta period lists due records
  with no dated, nonzero realization at the parent-record level. A realized
  amount in another schedule row for that record counts as movement.
  Already-covered and future schedules are not automatically exceptions.
  Incomplete realization evidence is separate from a confirmed zero.
- **Periksa** passes the period and review scope into Monitoring Accrual.
  The landing list and dashboard use the same predicate. Clear the scope
  to return to the regular monitoring list.
- Accrual and Prepaid each have one dashboard section with their financial
  totals, applicable review info, and chart. The old overlapping Pending
  charts are gone. Prepaid scheduled or entered amortization is not
  evidence of posting an SAP journal. The dashboard does not manufacture
  missing posting/reversal counts or links. Existing accounting data is
  untouched; only the dashboard read projection and monitoring filter change.
- Monetary dashboard values use Rp miliar. Counts and actual quantities
  retain their own units. The OI/EXP trend explicitly shows signed net
  amounts from up to six latest periods with data.
- Sidebar navigation uses one pending indicator and common route-loading
  fallback with reduced-motion support. Module-specific data recovery is
  still handled by its own view; it is not a second navigation transition.

Targeted tests on this runtime: 5 movement cases, TypeScript, changed-file
lint with no new diagnostics, Chromium at 375/1440 px (the filtered Accrual
landing, reset, slow navigation, reduced motion, and stale/denied reads),
and webpack build with 98/98 static pages. Browser and build data were
synthetic. Real role, report accuracy/export and performance release gates
remain open. No Production write, deployment promotion, or desktop-panel
change is included in this web batch.

### Verified data and OI/EXP sign colors

- The dashboard shows measured indicators only. Amounts or counts of zero
  remain visible when known; unverified journal indicators and empty review
  panels are not rendered. Module data and the summary API contract remain
  intact, including missing values. Review links still use the existing
  exact filtered scope.
- Both OI/EXP amount charts use the approved red for negative values and
  emerald for positive values. Zero stays neutral and signed amounts are
  always readable as text; colors encode sign, not performance judgment.
  The other module and brand colors do not change.

### Approved chart colors across modules

- Reused the approved Preview palette as shared chart colors. Category and
  series colors stay distinct; signed OI/EXP amounts use emerald/red, with
  neutral zero. Labels and line patterns complement color.
- Applied to Laporan Material, OI/EXP, Balance Monitoring, Cost Structure
  and HPP. The existing corporate red, dashboard module colors and
  comparison shadow are retained. No change to formula, data, or exports.
- UI/UX Pro Max settings: variance 4, motion 3, density 7. Used legible
  chart marks, compact legends and direct labels; did not adopt an
  alternative app theme or add a chart library.
- Local regression: Cost Structure 449/449; HPP 62/62; focused OI/EXP and
  Balance Monitoring 5/5. No Production data was used.
