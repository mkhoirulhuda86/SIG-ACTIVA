# September 2026 TB2000 isolated canary

This is staging preparation only. No SAP capture, deployment, schema change
to Production, or production publication is included.

1. Verify the actual database host/project is the dedicated Stage project
   before running any preparation. Reuse the existing approved staging actor,
   active paired device and existing scoped runtime role. An unchanged October
   deployment has immutable environment settings; the single existing device
   capability row is shared in Stage. Run serially and only after verifying
   there is no active October job or worker. Do not introduce a new credential
   just for this canary.
2. Use an authorized, read-only September-effective metadata source to approve
   the 176 mappings. The export is logical keys (`source`, `coa`, `action`,
   `groupCode`, `natureCode`) only. Exact shape: ADUM 107 INCLUDE plus 8 EXCLUDE,
   PASAR 59 INCLUDE plus 2 EXCLUDE; no duplicate key; no target on EXCLUDE.
   Use the canonical PostgreSQL checksum as a reconciliation control for an
   independently authorized source; it is not authentication. Do not include
   the private definition set, real GL values, actor/device IDs, prices,
   monthly adjustment data or source worksheets in source control.
3. Supply the approved definitions, count, canonical checksum, exact actor
   and device, and expiry externally via the psql variable `stage_payload`
   (object keys: `target` = `stage-tb2000-2026-09`, `ownerId`, `deviceId`,
   `expiresAt`, `approvedCount`, `approvedMd5`, `definitions`). Use an authorized
   admin session for this setup, with `ON_ERROR_STOP` always enabled. Default
   execution rehearses all operations then rolls back. Only explicitly setting
   `apply_stage=true` persists them after approval. Review the connection and
   payload before apply. For a non-psql driver, parameterize the same payload,
   remove psql meta-commands, and rollback explicitly unless apply is approved.
4. Read back the exact period and logical digest, and verify policy visibility
   as the staging role: exact new period and master only; queue INSERT/SELECT/
   UPDATE scoped to assigned active device, approved actor, September 2000 and
   correct typed form plan. Verify browser roles still have no queue/RPC
   access and no ordinary account can publish. No cost amounts, calculation
   outputs, older periods or adjustment writes change.
5. In only the September canary branch use `COST_TB_MULTIPERIOD_STAGING_ENABLED
   =true`, `COST_TB_MULTIPERIOD_ENABLED=true`,
   `COST_TB_STAGING_PILOT_PERIOD=2026-09`,
   `COST_TB_ADDITIONAL_PERIODS=2000:2026-09`,
   `COST_TB_2000_PRODUCTION_ENABLED=true` (existing shared scope switch),
   `COST_TB2000_FORM_PILOT_ENABLED=true`, and
   `NEXT_PUBLIC_HPP_AGENT_ENABLED=true`. Keep Production archive settings,
   October recovery, simulation, and retry overrides absent. Preserve existing
   Stage storage/database/auth variables.
6. Check a fresh authenticated heartbeat contains exactly September 2000 in
   worker and form capability lists. A stale capability does not enable the
   month. The existing paired-device and capability policies are
   period-independent, so no new devices/grants are needed for the serial
   trial. Run one staged job only after master, agent and benchmark checks.
   Validate capture, optional adjustment form, resume, REVIEW and signed
   XLSX. Stop without publication. After review/retention confirmation,
   disable the canary and remove only the seven named temporary policies if
   no job is active. Preserve the staged job's evidence; do not delete its
   period or mappings by default.

September 7000 is a separate lane. Check its effective logical snapshot,
monthly GI/DMO policy and native collector. Existing deployed 7000 Stage
form checkpoints enforce October; use separately named September invoker
entry points and scope-specific dispatch rather than altering the October
functions. Its independent native evidence must bind its own month; no
October material omission, DMO price, GI correction or workbook is reusable.
