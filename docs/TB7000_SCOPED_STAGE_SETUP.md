# TB 7000 typed Stage canary setup

The Stage SQL is a manual, default-rollback rehearsal, not a product period lock, Prisma migration, or production step. It derives calendar boundaries from the requested typed fiscal year and month and does not replace any existing slot or overlapping active definitions. Scope is one approved Stage actor, paired device, month, and bounded approval (no more than three days). No grants, accounts, credentials, adjustments, prices, quotations, or SAP/workbook values are created or copied. Existing scoped-role permissions remain required. An October/other-month role/policy is unchanged.

1. Obtain and independently verify the effective configuration-only mapping definitions on the read-only reference environment using the month parameters in `approved-scoped-definitions-readonly.sql`. Require equal positive opening/closing/logical-key counts, zero intramonth events, zero invalid targets, and a nonempty SHA-256. The same-period digest covers both company/year/month and canonically sorted definitions. Perform a Stage dry readback for unique active CoA and target translation and absence of overlapping period/mappings.
2. Invoke `prepare-scoped-stage.sql` on the independently verified Stage project only, with error-stop enabled, `stage_payload` and separately supplied `approved_sha256`. Payload shape: `{target:"stage-tb7000-scoped-v1",fiscalYear,fiscalPeriod,ownerId,deviceId,expiresAt,approvedCount,definitions}`; each definition has only `{source,coa,action,groupCode,natureCode}`. Omit `apply_stage` to roll back. Only an approved later operator action may set `apply_stage=true`. Do not run in production.
3. A committed exact scope is not readiness. Establish existing invoker rights and Stage storage, install the generic scoped form checkpoints and, only when independently native-proven, its scoped no-production-GI upgrade. Use the existing typed-period Stage Preview configuration and exact paired worker with new native period/capture/resume capabilities. Device advertises only what its local native collectors can run. No expiry setting or RLS change is needed in production.
4. Same job must capture real native SAP evidence, enter WAITING_FORM, submit authorized same-period prices and corrections, derive compact and adjusted Excel locally, then return and download the verified archive in Stage REVIEW. Omission of Medium requires native same-scope proof; missing price/log/rows alone is not proof. Never reuse October prices, adjustments, mappings or decisions as September defaults. Before production, separately reconcile against approved workbook/reference and confirm release. This setup grants no publication permission.

Local PGlite rehearsals use synthetic definitions and actors and do not contact any linked database or SAP.

## September isolation verification

The independently derived source and Stage definition digests agreed for all
758 effective September rules. The opening and closing definitions matched
and no within-month mapping changes or duplicate keys were found. All rules
translated to existing active Stage accounts and targets: no new accounts or
other periods were created. Stage contains one isolated September slot and
eleven expiring scope policies, with no queued job before native validation.
The typed form routines are security invokers, executable by the scoped Stage
role but not either browser role. The former October routines and Production
were not changed. This verifies Stage prerequisites, not a SAP extraction or
workbook result.
