# Biaya per Plant | Company 7000

## Preview
Menu Cost Structure & Fluktuasi → Biaya per Plant. Vercel Preview always uses a clearly labelled read-only simulated dataset. It never queries production closing tables or accepts uploads. Local development can use PLANT_COST_DEMO=1 with an isolated DATABASE_URL. Existing role/session policies still apply. No source workbook or credentials are committed.

## Dashboard and downloads
The dashboard reads the GHOPO sections instead of classifying by G/L prefix. It shows variable and fixed costs, per-category period totals and monthly movement, then expandable account and plant trends. Uncategorized lines remain visible separately. Zero-only accounts are hidden by default in the expanded view, but accounts with offsetting activity remain visible. Missing values are not zeros.

**Unduh GHOPO** returns one sheet for each published month in the chosen range, with all plants and accounts. It preserves the source sheet's order, values including subtotals, units and merged headings. It is a stand-alone values snapshot, not the upstream workbook: no formulas, external links, or other sheets. **Unduh tren terfilter** is the analytical workbook grouped by expense type and reflecting the active dashboard filters. Preview downloads are simulated only.

## Actual source and staging gate
A reviewer-confirmed, recalculated GHOPO closing for Company 7000 is an independent reporting source; it does not change Engine 1 or Engine 2. Historical sheets must match GHOPO MM.YY. A standalone GHOPO sheet needs the selected period in the title and complete INPUT_CLOSING if present. Reconcile each detail account to its plant sum. Dashboard values retain cent precision and distinguish explicit zero from blank. The record keeps source name, sheet, SHA-256, reviewer, publish time and only the selected GHOPO sheet's cached values. It does not retain or expose the original workbook. Publication and snapshot persistence are atomic. Identical workbook submissions are idempotent; a different file for the same period is rejected.

Apply only the two new additive migrations to the intended staging DB using the approved Supabase migration process, never all legacy Prisma migrations. Validate signed-in publication and access, then reconcile one actual period and verify both downloads. A closing created before snapshot support is not regenerated from totals; a separately approved backfill from its verified source workbook is needed. Production migration, release and upload are outside this preview.