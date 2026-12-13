# SAP TB lintas periode: checklist rilis

- November 2026 remains available using the legacy worker and existing release
  flags. Additional months are off unless `COST_TB_MULTIPERIOD_ENABLED=true`.
- Deploy the additive private `cost_tb_agent_period_capability` migration and
  the updated `tb-production-workbooks` Edge Function before enabling. Archive
  origin, private bucket, server-only access and hash verification are unchanged.
  Verify no SELECT/INSERT/UPDATE access for PUBLIC/anon/authenticated afterwards.
- Deploy the updated paired Windows package. The authenticated heartbeat / poll
  advertises exact `tbSupportedPeriods` as objects with companyCode, fiscalYear
  and fiscalPeriod. Legacy workers omit the field and can only claim November.
- Check that the intended company/month is present in a recent heartbeat, and
  that the worker has its approved period-aware SAP adapter and inputs.
  DMO/GI are supplied after the same job captures SAP. No fallback to a different period.
  The browser lists only freshly advertised additional months; future Jakarta
  calendar months are refused. Missing period slots can be created when a
  valid job is queued; if master mapping or queue creation fails the transaction
  rolls back. Existing mappings still respect each period's effective dates.
- An optional temporary canary `COST_TB_ADDITIONAL_PERIODS` restricts newer
  releases to a comma-separated list, e.g. `2000:2026-12,7000:2026-12`.
  Leave unset after rollout; no monthly Vercel configuration changes are
  otherwise needed.
- Smoke test using an authorized non-November period for each company:
  selector, exact claim/no cross-period claims, fiscal workbook validation,
  private archive download and review. Matching/finalized reviews obey the same
  existing replacement and period lock controls.
- Roll back by setting `COST_TB_MULTIPERIOD_ENABLED=false`. Additional jobs
  stop accepting new claims; leave the migration and Edge Function in place.
  Historical approved archives do not depend on the rollout flag. No SAP
  journal-evidence release or database access expansion is part of this change.

## Isolated Preview validation

- Use the existing SIG Activa Vercel project on branch `preview/tb-multiperiod`. Preview requires its own staging database, paired test device, and private `cost-tb-workbooks-staging` bucket on the SIG Activa staging Supabase project. Do not reuse the Production archive capability or connection.
- Enable `COST_TB_MULTIPERIOD_STAGING_ENABLED` only on that Preview branch. The staging archive function requires its own scoped capability digest and the paired web runtime requires the matching scoped capability; never put these values in the repository or in operator logs.
- Do not count the local 2000 October SAP extraction, the November regression run, or a synthetic queue test as the cross-period Preview acceptance run.
- Release gate: TB 7000 must capture live SAP evidence first. DMO/GI finalization must reuse the captured sources without another SAP pull. A hypothetical workbook is a separate test artifact and can never be published as an official TB. Any adapter that still requires DMO/GI before the initial pull is not ready for broad activation.
- Confirm the January opening/mutation logic for both adapters and real nonzero CKM3N receipt classification for 7000 before claiming full period coverage; no default zero, no reuse of November values, and no automated GL mapping if an account is genuinely unmapped.

The dedicated Preview acceptance run reuses the original `COST_TB_PREVIEW_DATABASE_URL`, `COST_TB_PREVIEW_DB_CA` and `COST_TB_PREVIEW_AUTH_SECRET`. No sensitive value needs a new key or to be copied out of Vercel. Preview claims only verified scopes for these two companies in the explicitly configured staging canary month and cannot publish a TB. Do not point this Preview at the production database.

## Acceptance: no fixed accounting period

The selected company, fiscal year, and month must flow unchanged from SIG
Activa through the job, SAP selectors and date ranges, saved capture evidence,
DMO/GI and adjustment forms, workbook headers/formulas, and the archived
version. Do not read dates or numeric defaults from the previous month's
template. A staging allowlist limits **which test may run**, not what the
worker can calculate. Do not replace the October pilot with a September-only
worker or require monthly deployment or environment edits after rollout.

Use March, April, June, September, December and leap-year February as offline
regressions on the same worker build; also test wrong-period evidence rejection
and January's prior-year opening balance separately. The requested live
acceptance is one September job for each company, serially on the paired
Windows runner, then compare the downloadable Excel files with the supplied
September references (sheet layout, live formulas, control totals, and
documented period adjustments). January is not part of this live test. A
working date calculation does not by itself prove January SAP opening
balances. No production promotion based on offline tests alone.

### Barriers found in the existing code

- Adib TB 2000's SAP pull uses the same fiscal year for the two
  S_PL0_86000028 ranges: periods 1 to M and periods 1 to M−1. It explicitly
  rejects M=1; the original script does not define January's comparison
  baseline. Do not assume prior December totals or force opening balances to
  zero. This is a business-logic verification requirement, separate from
  authorization to run a live January trial.
- The original TB 2000 processor also compares August 2026 live output
  against fixed historical totals. The historical check belongs in the
  regression suite only. Keep the existing scale, reconciliation and
  workbook-safety checks; this does not authorize changing the accounting
  formulas or rewriting the original Adib package.
- TB 7000's legacy October scanner/renderer contains fixed dates and special
  handling for verified October no-GI. Keep it for compatibility only. The
  new generic path must independently verify native evidence for the selected
  month; do not assume missing Medium GI or reuse October adjustments.

### September staging evidence (2000)

- The same original Stage job captured SAP, checkpointed the empty approved
  adjustment form, and returned the original workbook for review. The initial
  post-capture calculation exposed missing Chart of Accounts and active mapping
  entries. The valid entries were verified against native cost-center detail,
  Rincian Biaya, TB and the CS SIG summary formulas. In the isolated fixture,
  three catalogue rows and eleven mapped relationships were added; no source
  data, established mapping, approval or workbook was overwritten.
- The offline compact-engine replay tied the reference ADUM, PASAR and company
  controls to the rupiah. The same-job recovery claimed the preserved workbook
  and form without a SAP call. Stage returned REVIEW and the application's
  signed download matched the original workbook bytes; seven sheets and 4,699
  live formulas were preserved. The signed storage path uses the fiscal month
  as an integer (September is 9), while the application may display 09.
- Attachment comparison covered available stored reference amounts, not exact
  style or formula parity against its inaccessible original bytes. The
  structural HPP subtotal formula had no cached value in the native file;
  do not silently turn an absent cache into a reported zero. No production
  deployment, publishing, adjustment or SAP posting occurred.
- This does not imply a pass for company 7000, other SAP periods or the opening
  comparator. Verify September 7000 and its own immutable source and forms
  independently. The per-job recovery flag was disabled after use.
