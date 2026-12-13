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
