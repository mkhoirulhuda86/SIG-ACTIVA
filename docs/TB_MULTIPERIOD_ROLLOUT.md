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
  that the worker has its approved period-specific SAP adapter and inputs
  (including DMO/GI where applicable). No fallback to a different period.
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
