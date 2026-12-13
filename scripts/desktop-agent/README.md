# SIG Activa Desktop Agent | HPP staging

- Agent runs in the interactive Windows session, not as a session-0 service. Use PowerShell 7 if required by the workstation's policy. Use the exact approved HTTPS origin and a per-device token stored locally via DPAPI (-TokenFile and -SaveToken). Never put passwords or tokens in Git or chat. Deployment protection must allow the device through a separately approved path.
- For LocalAdapter, set the adapter in the local catalog and supply -SapProfilePath with a private copy of sap-profile.example.json. Confirm the local connection, SID, client and user. No password. openOnDemand only opens SAP for a queued job and never clicks through prompts.
- Check SIG Activa > HPP > SAP Data Sync or launch the read-only status window: pwsh -NoProfile -STA -File .\Show-AgentStatus.ps1. The window reads only local status and timestamps. Closing it does not stop the worker.
- The worker sends heartbeat updates while waiting or extracting. It does not claim work while SAP is not ready. If SAP login disappears immediately after claim or as the extraction fails, the current lease can return its own job to the queue. A crash or other extraction failure follows normal lease/failure handling.
- Apply only the additive presence migration on staging. Start with Synthetic. Review remains mandatory and publication locked.
- Offline acceptance: Test-DesktopAgent.ps1 runs synthetic worker tests without contacting SAP or SIG Activa. Show-AgentStatus.ps1 -SmokeTest opens the Windows UI briefly without starting the worker.

For the HPP bridge, use HppExistingScript.ps1 as the LocalAdapter and set the reviewed legacy extractor path in an uncommitted hpp-engine.local.json next to it (see hpp-engine.example.json). Keep a pinned approved copy of the HPP engine and its required dependencies; the adapter checks exact scope, price calculation and period before returning results.

The optional Windows tray control panel reads device-scoped queue metadata via listJobs (no extraction, credentials or result contents in responses). It can cooperatively pause the local worker or shut down the worker and tray. Install with the exact approved PowerShell 7 binary path in an untracked pwsh-path.txt and locally paired DPAPI token. The tray panel opens the configured Production SAP Sync page; do not reuse that pairing token on a different deployment.

For exact-period reruns only, poll includes optionalEmptyScope keys from the pinned published version if both COGM and quantity are null. A key absent from complete SAP output may be represented as null/null only when explicitly listed; unmatched required keys, extras and bad numeric values stop the adapter.

### TB multi-period local enrollment

The worker advertises exact validated `tbSupportedPeriods` rows, each with
`companyCode`, `fiscalYear`, and `fiscalPeriod`. A legacy adapter does not
advertise this property and remains November 2026 only. Company opt-ins still
apply. The worker verifies a job against its advertised exact period before
running or revising it; the adapter repeats local verification at execution.
Recheck the worker on the next controlled startup after updating approvals.

Keep existing `companies` baseline entries and November inputs unchanged. For
other periods, the local manifest may add `periodAware`, keyed by company. Each
company entry names one independently validated period-aware `script`, its
`sha256`, and a `periods` array (up to 59 exact periods per company). Example
shape, not an operational config:

```json
{
  "protocol": 1,
  "mode": "SAP_LIVE",
  "companies": {},
  "periodAware": {
    "7000": {
      "script": "Tb7000-PeriodAware.ps1",
      "sha256": "<64 lowercase hex>",
      "periods": [
        {
          "companyCode": "7000",
          "fiscalYear": 2026,
          "fiscalPeriod": 12,
          "dmo": {"file": "dmo-2026-12.json", "sha256": "<approved hash>"},
          "gi": {"mode": "NONE"}
        }
      ]
    }
  }
}
```

For a month with approved GI input, use `gi.mode=PINNED` plus `file` and
`sha256`. Approval JSON is local, has exact company/year/period and purpose
`APPROVED_PRODUCTION_DMO` or `APPROVED_PRODUCTION_GI`; the current DMO engine
expects two price rows. Never put approval contents in Git. `gi.mode=NONE`
means no correction was explicitly approved for that month; the adapter clears
older GI paths even if inherited in its environment. A new wrapper must use
only those approved scoped inputs and independently verify SAP receipts,
workbook headers, checksums, and reconciliation. Do not enroll a period based
on structural configuration alone. Production November wrappers and collector
are not reusable by swapping their month flags.
