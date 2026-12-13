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
