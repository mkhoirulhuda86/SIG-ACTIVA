# Biaya per Plant | Company 7000

## Preview
Menu Cost Structure & Fluktuasi → Biaya per Plant. Vercel Preview always uses a clearly labelled read-only simulated dataset for this module and never queries its production tables or accepts closing uploads. Local dev can use PLANT_COST_DEMO=1 with an isolated DATABASE_URL. Existing role/session policies still apply. No source workbook or credentials are committed.

## Actual source
Independent reporting snapshot of a reviewer-confirmed GHOPO closing for Company 7000, not Engine 1 or Engine 2. Use a saved, recalculated GHOPO workbook: historical sheet GHOPO MM.YY or standalone period-tagged GHOPO with complete INPUT_CLOSING when present. No GL grouping or accounting rule changes. Only four-digit plant columns and eight-digit detail accounts are read; subtotals excluded; each account must reconcile to its Total. Rp Juta converted to rupiah with two decimals. Missing period/cell remains missing; explicit zero remains zero. Persist source name, sheet, SHA-256, reviewer, and publish time; duplicate same-period workbook is idempotent and a changed workbook is rejected. A governed replacement workflow is not in this release.

## Gate for actual use
Apply only the new additive migration to the intended staging DB using the existing approved Supabase migration process; do not run historical Prisma migrations. Verify signed-in views and reviewer publication, then compare the same period by month/account/plant and export. Production migration, release, and upload are outside preview. Month/year filters share one data function with Excel. No chart or API changes to the existing engines.
