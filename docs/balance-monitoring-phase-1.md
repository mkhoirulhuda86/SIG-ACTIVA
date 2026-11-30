# Balance monitoring phase 1 — active SIG Activa repository

Source workbook inspected: eight sheets AR, OR, AP, Advance, OP ThirdPar, OP RelPar, GRIR, Accrual, header row 2; 22 raw fields A–V. Row 1 is a summary. Derived W–AB are never imported; report sheets ignored. Header matching is explicit and fails for absent/duplicate fields. Source sheet and Excel row are preserved; no deduplication by document number (SAP line item number not provided). Full workbook has not yet been run through this implementation.

## Staging import
Run locally with dependencies installed:
- `node scripts/balance-import.mjs raw "workbook.xlsx" new-private-staging-dir`
- `node scripts/balance-import.mjs masters "workbook.xlsx" new-private-master-dir`
- `node --test scripts/balance-monitoring.test.mjs`

Outputs private NDJSON staging with sheet counts and missing sheets. No live DB connection. Missing sheets are allowed for staging only; require coverage review before promoting an authoritative snapshot. File is committed by rename only after successful parse. Keep output outside repository. No workbook/customer data in source control.

## Independent master maintenance
- Party code normalized numeric leading zeros (retain source Vendor and Customer separately); combined reference master reflects workbook. Conflicting names/categories quarantined; no last-write-wins. Both distinct party codes flagged ambiguous; no code distinguished from unmapped.
- Grouping GL: carry forward group label, flag duplicate conflicting mappings. Normal side proposed from 11/21 prefix for initial master only; must be reviewed, editable master field; no inferred side for other accounts.
- Next: persist master with revisions, approved upserts and audit history; data quality screen for unmapped codes with frequency and exposure. Rejoin raw rows to current master without reimport; pin master version for reproducible published reports.
- Engine receives reviewed normal side, baseline and movement dates, exact fixed-scale decimal units, separate currencies. LO >365 days, abnormal opposite sign, baseline open at cutoff. No currency netting. Reason/Action, IB, partial clearing/reversals and sign rules require reconciliation.
- Database schema, migration, authenticated batch API, UI master maintenance, native page and navigation wiring are not yet implemented. For large workbook (~61 MB), use local/worker streaming and chunked staging rather than direct serverless multipart. Server-side authorization, atomic snapshot promotion, idempotent upload, audit and exact export required before deployment.
- Unit test file added; full Node execution, workbook streaming verification, Next build, native UI browser testing and production reconciliation pending. Draft PR only.


## Phase 1B implementation update
Supersedes earlier implementation-status bullets: additive Prisma models/migration, authenticated chunk endpoints, independent master maintenance with optimistic revisions and audit, unmapped top 200 and native data management page at /balance-monitoring are now committed. No sidebar entry yet, no active publication or production DB writes. Only finance writers (admin/staff accounting) can use these staging endpoints. Import manifest must match accepted counts; each source sheet/row unique per import and batch ID replay checked by digest. READY means staged, not reconciled. Cancellation retains data for audit. Full master conflict list still lives in local staging manifest rows; unmapped UI reports raw exposure by currency, not LO/AB. Direct XLSX browser upload is not yet implemented: local CLI converts to NDJSON, then upload via UI. Repeated uploads create separate snapshots, not additive active balances. No partial batch overwrites existing master; earlier successful master batches remain committed. Published master revision pinning, cross-snapshot reconciliation, full data quality and deployment gates remain pending.

Two groups of parser/engine assertions executed using fetched branch source in JS isolate and passed. Not a full Node/Next/Prisma integration test. Need full build, migration on disposable database, endpoint tests (auth, retries, concurrency, invalid records), CLI actual workbook run, full volume profiling, UI browser test, and financial reconciliation. Do not merge until these gates pass.

## Phase 1B grouped validation candidate
- Browser-side streamed XLSX parsing: raw/master separated; raw lexical decimal fidelity and sheet/source-row identity. No actual workbook or master identifiers included in source control.
- Request IDs and batch replay are idempotent; staging uses incremental received counters, final PostgreSQL grouped count/signed/gross reconciliation against source manifest. READY is still staging, never report publication.
- Master XLSX preview distinguishes new, identical, changed existing, and source conflicts. Only reviewed new rows are bulk inserted; existing edits use revision checks. Normal side must be reviewed.
- Added disposable PostgreSQL CI workflow and authenticated synthetic smoke test, plus optional local full-workbook integration harness. Local parser/manifest/worker-protocol tests passed (15 cases) and actual workbook parsed and matched independent raw signed totals for all eight sheets. Browser localhost access was blocked locally; actual Next.js build, migration, endpoint smoke and full-volume database timing still require validation. No production migration or merge.

## Validation correction
Initial run 46331035306 stopped at dependency setup because repository uses pnpm-lock.yaml rather than npm lockfile. PostgreSQL service initialization passed and Vercel preview status was success. CI now uses pnpm 10 with frozen lockfile. Added full-volume synthetic load (394659 rows across eight sheets), exact signed/gross manifest and measured end-to-end API duration, on loopback disposable database only. Synthetic volume is not the actual workbook, which remains local. No production migration. Follow existing controlled Supabase migration authority per DATABASE_RUNTIME.md, never run historical Prisma chain against production.
## Validation run 2 follow-up
Run 46335257462: 17/17 tests, full disposable PostgreSQL migration chain, Prisma generation, TypeScript, Next build and Vercel preview passed. The HTTP harness stopped at its first authenticated POST (403 Invalid origin versus expected 400), before DB writes. Align Next.js local host and test Origin on localhost (Next normalizes loopback URLs); keep the production middleware unchanged. Add explicit negative cross-origin and missing-origin browser-style tests, strict readiness and failure logging. Full volume remains pending until CI passes.

## V9 design transition — DO NOT MERGE legacy import
The approved monthly snapshot/hybrid architecture replaces full raw JSONB storage. See [V9 compact filter and hybrid foundation](balance-monitoring-hybrid-v9.md). Prior staging schema and API remain only a development regression baseline; remove before release. V9 components are not yet wired into live data routes. Production DB/storage remain unchanged. Keep this PR draft until hybrid upload, finalization, monthly retention, query/export, UI integration, and cloud/storage security tests pass.

## Hybrid lifecycle replacement
The unreleased raw JSONB import migrations and endpoint have been retired in favor of typed hybrid metadata and compressed CSV/gzip. See [hybrid lifecycle](balance-hybrid-lifecycle.md). Do not merge or apply production DDL until cloud storage, retention and query/dashboard/export gates pass.
