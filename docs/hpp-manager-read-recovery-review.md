# HPP manager read recovery

Based on the project's UI/UX Pro Max enterprise dashboard settings (variance 4, motion 3, density 7) and the SIG Activa master. This is a read-state and accessibility change only. Existing manager authorization, SAP Sync feature flag, period controls, publication/replacement confirmation, API, financial values and Desktop Agent behavior are unchanged.

- **Data Management:** a failed history read is not an empty history. Retry uses the exact requested year (including the existing latest-year selection). Rows retained for another year are hidden; a same-year snapshot survives transient failure and is explicitly labelled. Access denial clears the visible snapshot.
- **SAP Sync:** initial failed reads no longer render empty devices, an empty queue, or an inferred publication lock. Transient refresh failures keep the last visible results and label status stale. Access denial clears the privileged snapshot. The 15-second visible-tab GET and existing mutation flows are unchanged.
- Scrollable tables are keyboard reachable; updated read actions use labelled targets and visible focus.

Focused ESLint: both changed components. Run the optional fixture on a loopback-only Next dev instance at port 3118 with `AUTH_SECRET=synthetic-hpp-manager-fixture-only-offline-2026` and `NEXT_PUBLIC_HPP_AGENT_ENABLED=true`, then run `python3 scripts/hpp-management-browser-fixtures.py` with `HPP_FIXTURE_CHROMIUM` pointing at a local Chromium executable. All API responses are mocked in the browser and all writes/external requests are blocked. This does not test a hosted or SAP session or a live publish.
