# SIG Activa Desktop Agent | HPP staging

- Agent runs in the interactive Windows session, not as a session-0 service. Use PowerShell 7 if required by the workstation's policy. Use the exact approved HTTPS origin and a per-device token stored locally via DPAPI (-TokenFile and -SaveToken). Never put passwords or tokens in Git or chat. Deployment protection must allow the device through a separately approved path.
- For LocalAdapter, set the adapter in the local catalog and supply -SapProfilePath with a private copy of sap-profile.example.json. Confirm the local connection, SID, client and user. No password. openOnDemand only opens SAP for a queued job and never clicks through prompts.
- Check SIG Activa > HPP > SAP Data Sync or launch the read-only status window: pwsh -NoProfile -STA -File .\Show-AgentStatus.ps1. The window reads only local status and timestamps. Closing it does not stop the worker.
- The worker sends heartbeat updates while waiting or extracting. It does not claim work while SAP is not ready. If SAP login disappears immediately after claim or as the extraction fails, the current lease can return its own job to the queue. A crash or other extraction failure follows normal lease/failure handling.
- Apply only the additive presence migration on staging. Start with Synthetic. Review remains mandatory and publication locked.
- Offline acceptance: Test-DesktopAgent.ps1 runs synthetic worker tests without contacting SAP or SIG Activa. Show-AgentStatus.ps1 -SmokeTest opens the Windows UI briefly without starting the worker.

For the HPP bridge, use HppExistingScript.ps1 as the LocalAdapter and set the reviewed legacy extractor path in an uncommitted hpp-engine.local.json next to it (see hpp-engine.example.json). Keep a pinned approved copy of the HPP engine and its required dependencies; the adapter checks exact scope, price calculation and period before returning results.
