# Isolated Preview: recover a partially captured October TB 7000

This deployment candidate is off by default. It does not modify stored
source bytes or certify that a failed capture completed. Install
`ops/tb7000-form-pilot/capture-recovery.sql` only in staging, after verifying
the already-existing scoped Preview role and table permissions. SQL is
SECURITY INVOKER and grants EXECUTE only to that scoped role, not browser
roles. Confirm existence and execute privileges with `to_regprocedure`
and `has_function_privilege`; do not invoke the RPC to probe readiness.

Both the web recovery flag `COST_TB7000_CAPTURE_RECOVERY_PREVIEW_ENABLED`
and exact original period form settings must be active. The original
PREPARE requester makes one same-origin request containing only the SHA
of a locally verified partial-capture plan. The request expires two hours
after the original terminal SCRIPT_FAILED completion, independently of
the normal SAP lease. A new failure does not renew the one-shot attempt.
Any expired/incomplete/unverifiable prefix must not be forced through the
database. A fresh job is a separate option, not recovery.

Before using the route, install a fully compatible pinned Windows worker
that advertises recovery capability for the exact staged scope and knows
`SAP_CAPTURE_RECOVERY`. The claim sends the original ID and
`recoveryPlanSha256`. The worker verifies the actual local request/nonce,
plan bytes, receipt sequence, original file hashes and source timestamps;
no fake receipts, late backdating or external files. A failed module is
not a completed receipt. If a genuine saved raw export can be revalidated
with a pinned validator and explicitly included in the approved plan,
keep the original bytes and issue a new truthful receipt on recovery.
Real outstanding modules must complete before making the full checkpoint.
Only then send `captureForForm` with the new lease plus the same
`recoveryPlanSha256`. The normal same-job form flow follows thereafter.

The app cannot infer native evidence from a digest supplied by a user.
Absence of verifiable raw-export lineage or missing native modules cannot
be bypassed. Production, simulated jobs, finished archives and ordinary
new captures must not use this route.

## Existing full native checkpoint, MB51 handoff incomplete

If the same original job already has a verified full native checkpoint,
partial-prefix recovery refuses it. A separate one-job Preview pin
`COST_TB7000_FULL_CAPTURE_RECOVERY_JOB` requires the ordinary scoped
recovery and the existing exact no-production-GI trusted worker configuration.
The app route accepts exactly `checkpointKind:"FULL_NATIVE"`,
`checkpointSha256` (raw approved local recovery-plan SHA) and
`nativeCheckpointSha256` (raw original full checkpoint SHA). These must
be distinct. The original requester, paired device, original row, terminal
failure reason, two-hour expiry and absence of any result are still checked
by the existing invoker RPC. Full metadata attaches within its same
transaction; no additional DB privilege or migration is needed beyond
the existing recovery SQL. A pinned full job cannot be requeued as partial.

A worker ready to run this lane advertises
`tbCaptureRecoveryCapable:true` and `tbFullCaptureRecoveryCapable:true`
alongside the existing exact 7000 form and no-production-GI capability.
Claim is `SAP_CAPTURE_RECOVERY` with `recoveryCheckpointKind:"FULL_NATIVE"`,
`recoveryPlanSha256`, and `recoveryNativeCheckpointSha256`. Verify exact
original request, job/nonce, full checkpoint and original report digests
before accessing any missing MB51. Never replace existing artifacts or
re-run completed sources. Valid existing MB51 can be recomputed offline;
if missing, finish only native MB51 with the original scope and preserve
its evidence. On `captureForForm`, echo both hashes and mode and supply
validated no-GI evidence with the new claim lease. Old lease replay or a
missing prior MB51 receipt is not a shortcut.

Read-only Stage preflight, using the known existing Preview DB role:

```sql
WITH r AS (
  SELECT to_regprocedure('public.tb7000_request_capture_recovery(uuid,character varying,integer,timestamp with time zone,text)') AS f
)
SELECT f IS NOT NULL AS installed,
       CASE WHEN f IS NOT NULL THEN has_function_privilege('sigactiva_tb_preview',f,'EXECUTE') END AS stage_execute,
       CASE WHEN f IS NOT NULL THEN has_function_privilege('authenticated',f,'EXECUTE') END AS browser_execute
FROM r;
```

If the function is absent, the patch does not initiate installation.
If the original time window expires before the paired worker can claim
and verify local evidence, do not extend it manually or rewrite a row.
