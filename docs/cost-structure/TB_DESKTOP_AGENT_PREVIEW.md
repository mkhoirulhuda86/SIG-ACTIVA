# TB Desktop Agent preview

Work is scoped to the existing SIG Activa project and a separate staging database and private workbook bucket. Never run this pilot against a production database or production storage. Browser upload authorization and device authorization are distinct. The stage gate requires the exact same explicitly configured staging project for both resources.

## Required flow

1. An authorized Cost Structure preparer requests an explicit company (2000 or 7000), fiscal year, and period.
2. The shared Desktop Agent claims one SAP job at a time. If SAP is not ready, keep the request queued, and notify without collecting credentials or changing SAP security settings.
3. A local allowlisted runner reads SAP reports, verifies fiscal scope and worksheet completeness, and creates the original macro-free workbook. Do not accept a command, script path, arbitrary URL, or target outside the job scope from requests.
4. The server checks device ownership, lease, pinned company/period, byte length and SHA-256, and completes parsing/controls in staging storage. Retry with identical evidence must be idempotent.
5. Display an Engine 1 review candidate with existing period state. Never activate a failed, incomplete or unreviewed upload. Existing active versions and finalized periods stay unchanged.

## Evidence needed before rollout

- TB core: validate GL detail and amounts against the accepted workpaper, not just net totals.
- Company 2000: distinguish full SAP Debit used for reconciliation from in-scope cost-account Derivatif; excluded accounts remain audit-visible. A macro-free SAP workbook must still be readable by SheetJS.
- Company 7000: source clinker Receipts for the selected fiscal period; do not carry the September formula cell or assume blanks are zero. Separate Statistical summaries and FBL3N detail; verify Plant for GHoPO/DRV and preserve explicit prior-period adjustments rather than treating them as in-period movements.
- Test offline and via staging, including repeated upload, invalid scope, missing source, occupied SAP, and an existing production-period fixture. Do not ship credentials, workbook evidence, or SAP exports in Git.

## Pilot configuration

Only enable on the intended preview branch with a matching staging PostgreSQL
connection, Supabase API URL and service credentials, plus the private bucket
`cost-structure-stage`. `COST_TB_AGENT_PREVIEW_ENABLED` defaults off; the guard
also requires `COST_TB_AGENT_STAGING_PROJECT` to match both connections. Apply the
queue migration only to the staging target for this pilot. The UI is under
Upload & Proses and does not appear in production.

Use a separately paired staging Desktop Agent and an explicitly configured
preview origin. A local catalog entry may enable the pilot:

```json
{
  "protocol": 1,
  "handlers": {
    "COST_TB_EXTRACT": {
      "previewOrigin": "https://your-preview.vercel.app/",
      "mode": "LOCAL_FIXTURE",
      "adapterPath": "C:\\LocalApprovedTools\\Run-TbPreviewFixture.ps1"
    }
  }
}
```

The fixture environment variable `SIG_ACTIVA_TB_PREVIEW_FIXTURE_MANIFEST` points
to a local JSON file with `mode`, `companyCode`, `fiscalYear`, `fiscalPeriod`,
`workbookPath`, and the known lowercase `sha256`. This is clearly marked as a
local fixture in the job panel. A promoted `SAP_LIVE` adapter must implement the
same local argument contract and cannot be considered ready based on fixture
tests. No desktop credentials, bypass values or workbooks belong in source
control. Pilot return payload is capped at 2 MiB before Base64 encoding.

The queue uses the shared device lock with HPP and Settlement and stores review
files separately from active Cost Structure uploads. To run the checks:
`pnpm test`, `pnpm test:tb-agent`, `pnpm test:hpp`, and `pnpm exec tsc --noEmit`.

## Integrated local smoke test

Run `pnpm smoke:tb-agent-http` after installing the locked dependencies. It uses
a disposable local PostgreSQL engine and the actual request handlers and
migration. Sign-in and private blob storage are explicit fixtures; no external
project, real SAP session, or actual dataset is used. It exercises the complete
HTTP transport through the candidate download, prevents a duplicate request,
checks isolated device ownership, verifies the downloaded bytes, and tests that
the preview routes refuse a production deployment marker. Existing active
financial data is never activated or changed by the candidate review flow.

On the target branch only, configure `NEXT_PUBLIC_HPP_AGENT_ENABLED=true` to
expose the shared agent API. Do not use that flag as a substitute for the
independent TB staging gate or turn on HPP automatic publishing for this pilot.

## Reconciling period-specific HPP controls

When the accepted period workpaper excludes an additional G/L from the HPP
control or contains a manual accounting correction, identify and reconcile each
item separately against the locked Engine 1 base (account group 5 less Mortar).
Keep the differences as period-specific review evidence until their accounting
treatment is confirmed. Do not generalize a workpaper cell range into a policy,
add an adjustment to force a match, or treat a cross-month support cell as
evidence of zero receipt activity.
