# Settlement SAP in Monitoring Accrual

Preview only. The Vercel preview is enabled on the Settlement branch only. For local development set `NEXT_PUBLIC_SETTLEMENT_PREVIEW=1`. This slice has no API call, auth bypass, SAP write, posting, queue, or downloaded SAP data. Production must not set this flag.

## Desktop-agent handoff after preview approval

- Use typed fiscal year/period, company, plant derived from company, and independent PM range. Show 7000 only, 2000 only, or 7000 then 2000. The second company has an independent Test Run and review. Preserve the original KOC4 Excel; keep no-order distinct from partial/failure.
- `PM SI`: replace the entire order list from the current KOC4 result, verify count and exact membership, then save once. Do not restore or save again after a completed run. Lock the shared variant for the company run, reject concurrent changes or SAP-session ambiguity. Check the saved company and other fields before editing. Existing shared variant was observed on 2000; if it does not match the selected company, stop and surface the mismatch. Do not silently rewrite other fields as part of order refresh.
- Enforce a preview-stage job that can only execute KO8G with verified Test Run enabled. Persist provenance, per-order outcome, exceptions, request/snapshot fingerprint, and SAP result evidence.
- Expose Production Run only to authorized users on the immutable review snapshot. Require explicit confirmation of company, fiscal period, exact order set, and prior settlement reconciliation. Disable for unknown result, unreconciled previous attempts, empty scope, stale/mismatched evidence, or exceptions outside an independently reviewed scope. No automatic retry of an uncertain Actual Run.
- Treat a button in the browser as presentation, not authorization. Enforce authorization, single-use permit semantics, duplicate checks by company/period/order, and pre-commit verification in backend and agent. Do not expose an arbitrary SAP command to the job queue. Keep the Actual Run executor disabled until tested in a dedicated non-production environment and explicitly released.
