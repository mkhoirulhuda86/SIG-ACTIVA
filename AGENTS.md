# AGENTS.md

## Repository scope

This repository is SIG ACTIVA, an existing production-oriented accounting application. New work for the Cost Structure & Fluktuasi Biaya module must integrate with the existing architecture instead of creating a second application.

Before changing code for this module, read all documents under `docs/cost-structure-fluctuation/`.

## Existing architecture to preserve

- Next.js 16 App Router + React 19 + TypeScript.
- PostgreSQL through Prisma.
- Existing custom session authentication and role model.
- Existing Sidebar/Header/UI component system.
- Existing Accrual, Prepaid, Material, Fluktuasi OI/EXP, User Management, and Security modules.

Do not replace the existing auth stack with Supabase Auth or introduce direct browser-to-database access.

## Database runtime and migration authority

Read `docs/cost-structure-fluctuation/DATABASE_RUNTIME.md` before any database/schema task.

The current production architecture is explicitly:

```text
Next.js/API → Prisma Client → pg/PrismaPg → Supabase PostgreSQL
```

Prisma Client is still the active runtime ORM and must not be removed or bypassed merely because the database is hosted in Supabase.

Production did not have an active Prisma `_prisma_migrations` ledger for the legacy schema when audited on 2026-08-30. Starting with Cost Structure Phase B, approved production DDL is tracked/applied through controlled Supabase migration tooling.

Critical rules:

- do not run the entire historical `prisma migrate deploy` chain against production;
- do not run `prisma migrate reset` against production;
- do not run `prisma db push` against production;
- do not fabricate legacy `_prisma_migrations` records without a separately approved baselining project;
- repository Prisma schema/migration SQL must remain synchronized with the approved Supabase production DDL;
- use the existing `lib/prisma.ts` server-side runtime pattern for application queries.


## Controlled production database corrections (all agents)

Branch protection governs source-code delivery, not authorization to change
production data. An explicit instruction from the authorized system owner to
correct specified production records is permitted without a code PR only when
the correction is a controlled data operation. It is not standing authorization
for unrelated changes, schema modifications, SAP postings, or security bypass.

- Diagnose the root cause and verify the target project, environment, company,
  fiscal period, business keys, affected records and accounting impact using
  read-only queries. Prefer correcting source/master/rule input and rerunning
  the approved calculation or supported application workflow; never manually
  overwrite finalized calculated amounts to conceal a discrepancy.
- Before any write, record the owner's instruction and exact scope, proposed
  correction, expected before/after values or row counts, reconciliation
  controls, risks and rollback plan. If the scope or accounting treatment is
  ambiguous, pause for clarification. Destructive, irreversible, broad-scope
  or materially different changes require separate explicit approval.
- Preserve a secure, access-controlled, minimal pre-change snapshot of affected
  records and relevant relationships, sufficient to restore the original state.
  Verify that restoration is feasible; do not commit production records,
  credentials or backups to GitHub or expose them in logs or external services.
- Test the correction against synthetic/disposable data or an approved isolated
  environment where feasible; use parameterized SQL, least privilege, precise
  primary/business keys and expected-state predicates. Use transactions,
  validate affected row counts and business invariants before commit, and
  roll back on ambiguity, unexpected counts, concurrent changes or failure.
  Never use unrestricted update/delete, truncate, reset, or disable constraints,
  RLS, authorization or audit controls as a shortcut.
- After the authorized correction, independently verify before/after counts,
  financial totals, related records, audit trail and relevant application
  behavior. Report the reason, scope, reconciliation, outcome, timestamp,
  rollback reference and remaining risk to the owner without exposing secrets.
  Do not modify unrelated records or execute live SAP transactions as tests.
- Fix a program defect separately through a tested PR, with the required
  security and regression gates. Production DDL remains subject to the
  controlled migration authority above; no direct push, administrator bypass,
  or weakening of branch protection is permitted for a hotfix. An authorized
  deployment rollback does not by itself authorize a database rollback.

## Critical isolation rule

The existing `Fluktuasi OI/EXP` module is a different business process and must remain functional.

Do not repurpose or destructively modify:

- `app/fluktuasi-oi`
- `app/overview-fluktuasi`
- `app/detail-akun-fluktuasi`
- `app/api/fluktuasi/*`
- Prisma models beginning with `Fluktuasi`

The new module must use separate namespaces such as:

- UI: `/cost-structure/*`, `/cost-fluctuation/*`
- API: `/api/cost-structure/*`, `/api/cost-fluctuation/*`
- Domain logic: `lib/cost-structure/*`, `lib/cost-fluctuation/*`
- Database models: `Cost*`

## Business architecture

The module contains two engines.

### Engine 1 — Monthly Cost Structure

Input -> validation -> source reconciliation -> mapping -> existing business formulas -> monthly cost structure -> reconciliation -> finalize -> dashboard/export.

Engine 1 replaces the existing monthly Excel cost-structure preparation process.

### Engine 2 — Fluctuation Analysis

Finalized Engine 1 historical data -> MoM/YoY/YTD -> variance -> contribution -> materiality -> commentary -> review -> dashboard/export.

Engine 2 must never calculate directly from uploaded raw Excel files. It consumes only finalized Engine 1 data.

## Input rule

- One Excel workbook per company and fiscal period.
- Workbook contains multiple source-data sheets.
- There is no META worksheet.
- Company, fiscal year, fiscal period and upload note are entered in the Upload Data form before upload.
- Source workbook contains data only.

## Company scope

### Company 2000

- ADUM
- PASAR

### Company 7000

- HPP
- ADUM
- PASAR

Engine 1 scope is company-specific: Company 2000 final SI includes validated CC_DRV effects through ENGINE1_2000_V2, while Company 7000 DERIV remains excluded from Engine 1. Engine 2 uses SI for Company 2000 and separate GHOPO plus DERIV analysis bases for Company 7000; DERIV is not a Cost Group.

## Locked financial formulas

Do not redesign or simplify existing validated workbook logic.

- Batubara: follow the validated existing workbook formula.
- OA: follow the validated existing workbook formula and keep OA inside PASAR.
- 7000 Total HPP = total cost of account group 5 minus account-group-5 COGS Mortar.
- 7000 Selisih Persediaan = Total HPP minus total of all HPP natures from Bahan Baku through the last nature before Selisih Persediaan.
- Therefore total of all HPP natures must reconcile exactly to Total HPP.

Do not hard-code Excel row positions. Identify business items through explicit mappings/rule codes.

## Source controls

For every Cost Center Group source:

`sum(detail per COA) = reported CC Group total`

A non-zero difference blocks calculation.

Additional controls:

- Validated source must be fully accounted for by mapping, explicit exclusion, or reclassification.
- Nature total must equal its underlying COA detail except calculated/residual natures.
- Cost-group total must equal sum of its natures.
- HPP reconciliation difference must be zero before finalization.

## Mapping rules

- Mapping belongs in system master data, not monthly workbook files.
- Unmapped COA must never silently become zero.
- New COA must be resolved or explicitly excluded with a reason.
- Historical mappings must be versioned/effective-dated.

## Accounting data types

For all new financial amount fields use Prisma Decimal / PostgreSQL numeric, not Float.

Recommended baseline: `Decimal @db.Decimal(20, 2)`.

Never manually edit finalized calculated amounts. Correct source/mapping/rule input and rerun calculation instead.

## Calculation principles

- Calculations must be deterministic and idempotent.
- AI must not calculate accounting amounts or decide business formulas.
- Missing comparison periods are not zero.
- Percentage variance denominator zero must be represented as N/M through status/null semantics, not a numeric 0%.
- Calculation results must be traceable to upload version, source sheet/row, mapping/rule and calculation run.

## Authorization

Reuse the existing session system.

Add module-specific server-side authorization helpers rather than weakening or globally changing existing finance helpers.

Baseline intent:

- Read: authorized finance roles.
- Prepare/write: ADMIN_SYSTEM and STAFF_ACCOUNTING.
- Review/finalize: ADMIN_SYSTEM and SUPERVISOR_ACCOUNTING.
- Administration/master changes: ADMIN_SYSTEM.

Enforce permissions in API/server code, not only in UI.

## Development discipline

- Work phase-by-phase using `docs/cost-structure-fluctuation/DEVELOPMENT_PLAN.md`.
- Do not implement later phases early unless required by an accepted dependency.
- Preserve unrelated existing behavior.
- Add tests for every financial rule before UI polish.
- Golden workbook reconciliation is a release gate.
- Do not proceed from Engine 1 company 2000 to 7000 until the 2000 golden tests pass.
- Do not proceed to Engine 2 until Engine 1 finalized outputs pass golden reconciliation for both companies.

## Remote push and Vercel preview-build discipline

Repository changes that trigger remote preview builds must be batched deliberately.

- Do not push one file, one minor fix, or one small refactor at a time.
- Collect a meaningful task package in the working tree, run applicable tests/lint/build, then push the package once.
- Local commits are allowed, but remote pushes should be minimized and normally occur once when the assigned task is complete.
- Parallel branches may work independently, but each lane should avoid incremental remote pushes unless a remote push is strictly required to unblock another lane.
- Do not create/update extra remote branches merely for experimentation when local work is sufficient.
- Treat Vercel preview-build quota as a shared project resource.

## Update Cycle SAP submodule

`Update Cycle SAP` is a separate operational submodule under Cost Structure. It supports monthly SAP allocation-cycle maintenance and must not alter the authoritative Engine 1 or Engine 2 accounting results described above.

Before changing any of these namespaces, read **all** documents under `docs/cost-structure-cycle/` in addition to the existing Cost Structure documentation:

```text
app/cost-structure/cycle/*
app/api/cost-structure/cycle/*
lib/cost-structure/cycle/*
CostCycle* Prisma models
```

Cycle-specific rules:

- use isolated `CostCycle*` models and lifecycle; do not repurpose existing CostPeriod/CostUpload/CostSourceRow or Raw V2 models;
- source workbook contains both `7FT1GF` Fixed Cost and `7VT1GF` Variable Cost;
- UI control grain is one toggle per Receiver Cost Center, never per Segment;
- authoritative allocation/reference logic stays server-side and deterministic;
- private SAP workbooks and private row-level golden data must never be committed to GitHub;
- generated output is a controlled delta workbook for manual SAP upload, not direct SAP posting;
- preserve the file ownership and parallel-work boundaries defined in `docs/cost-structure-cycle/DEVELOPMENT_PLAN.md` when tasks are running concurrently.

When a generic Cost Structure rule conflicts with a Cycle-specific business rule, `docs/cost-structure-cycle/*` governs only the isolated Cycle domain. It must not be used to change existing Engine 1/Engine 2 behavior.

## Required checks before completion of any coding task

Run the repository's applicable lint, build and tests. Report any existing unrelated failures separately; do not hide them by weakening checks.

## Mandatory UI/UX skill workflow (all agents)

Before starting any task, read this AGENTS.md, read `.agents/skills/ui-ux-pro-max/SKILL.md`, and determine whether the task affects UI/UX (including user-facing errors, workflows, charts, forms, navigation, responsive layout or accessibility). For every UI/UX task, also read `design-system/MASTER.md` and any applicable page overrides before editing. This applies even when the agent does not automatically discover skills. For pure backend/infrastructure changes, record why no design search is needed.

- Run the bundled local search for the actual task: `python3 .agents/skills/ui-ux-pro-max/scripts/search.py "error summary validation" --domain ux`; for new pages use `--design-system`; for implementation use `--stack nextjs` as appropriate. On Windows use `py -3` or `python`. Review `.agents/skills/ui-ux-pro-max/references/quick-reference.md` and relevant reference material before final review.
- Treat recommendations as advisory: user instructions, existing design identity, accounting rules and security take precedence. Never overwrite the master design system or install new dependencies automatically.
- If shell/Python is unavailable, read the skill and relevant local references directly, disclose that search could not run, and never fabricate search results.
- Before completion, report skill files read, actual query/result (or fallback), UI/UX decisions, test results and remaining issues. Include the evidence in PR descriptions. Run applicable lint/build/tests and responsive, keyboard and interaction checks; do not claim unperformed checks.
- Batch changes into one meaningful remote push. Do not redesign unrelated screens or change production data.

## Mandatory security and software supply-chain policy (all modules and agents)

This section is a release gate for **every** change, including UI, backend, CI,
installer, Desktop Agent, SAP automation and OTA. Read
`docs/security/RELEASE_SECURITY.md` before starting. Security overrides convenience,
speed and design suggestions; never weaken a control to make a test pass.

- Threat-model the change: assets, trust boundaries, roles, unauthorized access,
  injection, file uploads, secrets, data exposure, abuse and failure paths. Use
  server-side authorization with verified active accounts, least privilege,
  strict input validation, same-origin checks and fail-closed behavior. Do not
  use real SAP credentials or production transactions/data for tests.
- Prefer existing vetted dependencies and platform standard libraries. Before
  introducing/upgrading any direct or transitive dependency, verify the exact
  package identity and publisher, official source/repository, maintenance status,
  security advisories (including development/build dependencies), license,
  dependency tree, integrity hash, lifecycle scripts/native binaries, and
  documented malware/compromise or repeated unexplained antivirus detections.
  Record the evidence and rationale in the PR. Popularity alone is not trust;
  do not adopt abandoned, typosquatted, unverified or suspicious packages.
- Use a pinned, frozen lockfile with integrity hashes and trusted registries.
  Never add an arbitrary URL/Git/local tarball, execute a remote install script,
  introduce unapproved postinstall/build scripts, obfuscated loaders/packers,
  or opaque executable payloads. Review all lockfile changes. The existing
  SheetJS official CDN exception is version-and-integrity bound; any change
  needs explicit review. Do not add SpiderBanner.dll or other unreviewed NSIS
  plugins; prefer the existing signed ZIP installer architecture.
- Run the all-dependency security audit (including dev/build), policy checks,
  affected regression tests, TypeScript/build and security tests. Block
  unresolved findings, missing evidence, failed or skipped checks; do not
  suppress advisories or use an unsupported override without compatibility tests.
  Run secret scanning and inspect supply-chain changes before merging.
- Installer/OTA releases must use independently verified immutable source,
  signed manifests, SHA-256 for exact artifacts and approved publisher custody.
  Retain provenance, component/version inventory, source and final hashes.
  For native executables check trusted Authenticode publisher evidence as
  applicable. Antivirus scanning is not a mandatory gate for every development
  or release; use it based on artifact risk, incidents and applicable corporate
  endpoint policy. Record scan evidence when performed. A clean scan is
  point-in-time evidence, never a guarantee of future detections.
- If antivirus/EDR reports a suspicious or malicious file, **stop release**,
  preserve evidence/hash, investigate source and compare verified upstream
  binaries, use an isolated Windows environment and authorized vendor
  false-positive submission if appropriate. Never disable antivirus, add
  exclusions, bypass endpoint protection, repackage merely to evade detections,
  or upload confidential SAP/company files to external scanners.
- Use PRs to main; merge only the exact tested head after all required checks
  and preview are green. Protect main against direct/force pushes and deletion.
  Never publish an unsigned installer or OTA candidate; private
  signing credentials must stay outside untrusted CI. If a gate cannot run or
  branch protection is unavailable, disclose it and do not claim enforcement.
- Record security decisions, remaining risks, scope and evidence. Do not call
  a release malware-free or guarantee no antivirus alert. Verify production
  build/alias and read-only smoke after an approved merge; never change
  antivirus settings or run live SAP posting as a security smoke test.
