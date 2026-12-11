# Settlement Desktop Agent adapter (candidate)

This local Python entry point accepts JSON with exactly mode TEST_RUN, company (7000 or 2000), fiscal year and period. It has no Actual Run code, does not start a job by itself, and is not wired into the HPP-only server queue.

Example request: {"mode":"TEST_RUN","company":"7000","year":2026,"period":12}
Machine config: {"koc4Script":"C:\\path\\Settlement_Uji_KOC4.vbs","sapProfile":"C:\\path\\sap-profile.production.json"}
Call: python settlement_test_adapter.py --config <config> --request <request> --work <new absolute job directory>

- Use the existing authorized Python/pywin32 environment. The adapter pins the tested v2.0D7 KOC4 VBS by SHA-256. The VBS is selected by machine config, never by a worker job. Do not substitute the legacy Actual-capable launcher.
- KOC4 is run in nine PM01–PM19 batches with the current validated company/plant mapping. Keep full Excel and original order list in the local job folder. No company profile/password is committed.
- KO8G accepts only the single approved logged-in SAP session, and the matching company on PM SI. The adapter replaces the order list in bulk and verifies membership across all GUI pages with no fixed order-count cap. The 2,500-order paging test is offline; live bulk SAP verification is still required. Replaces only order entries; does not restore PM SI. Saves once if there is a change, and verifies exact order membership plus all other criteria before executing. Unknown status is not success; no replay on an uncertain call. The output confirms the test result and evidence path, not a posting count.
- The job dispatcher must hold the shared desktop/SAP lock for this entire operation and keep Settlement disabled until queue authorization, heartbeat, assets distribution, compatible SAP non-production replay and report ingestion are verified. Never run it concurrently with HPP, another Settlement, or an operator editing PM SI.
- The evidence files and logs marked private are local. Product reporting needs separately authorized filtering/ingestion and proof of exact order-level attribution for exceptions.

Offline checks: from this directory, run python -B -m unittest test_settlement_test_adapter.py. No SAP or network access is used by the tests.
