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

## Legacy Test Run clipboard contention and write recovery

- Actual mode uses direct clipboard overwrite without reading or restoring previous content. At most three writes are attempted, then the verified list is pasted once. KO8G Execute is never repeated.
- Retain the native owned clipboard window and bounded lock acquisition from PR #76. If `SetClipboardText` fails with a transient/ambiguous native error, restore and verify the original text while the clipboard remains locked; release the lock and allow only one retry. Check clipboard sequence and text before retry. Unknown error, concurrent copy (including identical text), failed restoration, or repeated failure holds the job before posting.
- Native error codes, phases, attempts, and exception class only are recorded in the job's local `clipboard.private.log`. Never publish clipboard contents or raw SAP evidence.
- KOC4 60-minute timeout from main and the exact variant readback/one-time authorization are unchanged. Offline suite: `python -B -m unittest discover -v` from this directory. Windows/pywin32 and SAP replay are separate acceptance gates.
- Distribution: use the approved signed Agent release flow or the workstation's approved maintenance channel; a GitHub merge alone does not update the installed Windows runner. Verify adapter SHA-256 on the idle agent, run a synthetic clipboard fixture and confirm the new heartbeat before resuming scheduled jobs. Never retry a job with uncertain posting outcome.

## Actual Settlement: parallel KOC4

Actual Settlement uses three newly opened, dedicated SAP GUI sessions and a single dynamic queue of nine PM groups. The existing SAP session remains untouched during KOC4. The runner uses the requested fiscal year and period and the company-to-plant mapping (2000: 2*, 7000: 7*). Each worker pulls its next group as soon as it frees up, and its window is closed as soon as no unassigned groups remain. A missing batch, unexpected window, or incomplete cleanup stops before KO8G. Only verified complete results produce a TXT order list (no workbook) and the original SAP session performs KO8G with the existing one-time posting grant.

For OTA, build from the reviewed Git revision using Prepare-SettlementParallelPayload.ps1 and the installed verified OTA slot as the pinned compatible baseline. The script prepares a new payload out of place. Preserve the external installation and all unrelated modules. Use the file allowlist returned by the script, build once via ota-release.py, and follow the signing, verification and private registration process. Building the candidate neither registers nor activates it. The operator starts the rollout in Perangkat & Pairing only after the queue guard allows it.
