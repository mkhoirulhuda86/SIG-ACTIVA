# Managed TB session integration (candidate)

This source-only overlay is specific to the independently pinned production TB
2000 and 7000 November 2026 adapters. It does not add a new company/period,
change accounting formulas, alter the catalog/private configuration, loosen
existing workbook validation, upload data, or silently fall back to a different
SAP session.

## Worker contract

After the worker obtains its exact primary session under the existing global
mutex, it invokes `Run-ManagedTbLiveAdapter.ps1` with the usual RequestPath,
WorkbookPath and SapProfilePath plus OriginalAdapterPath (the catalog's
previously verified installed live adapter). Its child environment must contain
`SIG_ACTIVA_SAP_SESSION_ID` (full COM session ID) and
`SIG_ACTIVA_SAP_PROFILE` (approved local profile file). Each sub-script binds
that exact ID, confirms the configured system/client/user, waits for Busy to
clear, and refuses an unexpected modal or non-home initial screen. The bound report scripts never
create or close sessions on their own. The TB7000 coordinator may create only
one verified additional session; the worker releases the primary lease.
A readiness preflight failure before any extraction returns exit 75; after the
extraction begins no failure can be reported as defer.

The adapter validates the original local manifest, wrapper/toolchain and
configuration before staging a new code-only overlay beside the job. Explicit
old source SHA-256 pins and exact patch markers protect the transformation.
Generated source receipts, module/collector manifests, and changed wrapper
helper pins are computed from transformed bytes. Private data/template files
stay at the original configured paths and remain subject to the original
business validations and pins. The existing adapter rechecks the final output
as ordinary macro-free XLSX. A different installed baseline requires review,
not a permissive patch or auto-approval.

TB2000: the same shared queue uses a leased primary and one verified secondary.
M1 (S_PL0) and ADUM (S_ALR) begin concurrently; the first available lane takes
PASAR, then DRV. The original Adib processor/template, fiscal and CC source
validation, and normalization are unchanged. A free owned secondary closes
immediately; a successful primary returns home for lease release. TB7000:
the worker-reserved primary session and one verified additional SAP session
share the same dynamic queue. M1 (S_PL0) and M2 (S_ALR) begin together. The
first available session immediately begins FBL3N days 01ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“15; the other takes
days 16ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“30. After its FBL3N work, either free lane takes the next pending
CKM3N/Clinker or COOIS/KOB1 work. Each additional session closes when there
is no remaining SAP work; the original user session is never closed. M4 STAT
reuses the same-job M2 evidence and assembly remains offline. No parallel
posting is permitted; Settlement Test Run/Posting is unchanged.

Before each report execute, the runner verifies the exact session is idle
and the existing report selectors remain valid. After Execute, wait for
SAP to finish before reading results. M1 Excel COM, KOB1 clipboard/native
export and FBL3N native export share a single Windows mutex; the other SAP
queries can continue while an export is in progress. For FBL3N, each date
half is independently validated and both raw source artifacts and hashes are
retained. Each native exported workbook uses a date-range suffix and a job-specific
identifier, because Excel rejects equal basenames even in different directories.
The merged XML is explicitly derived (not represented as a new SAP
export) and the complete row multiset is reconciled before running the
unchanged month-level validation and financial engine.
For KOB1, the job-local sap_session.txt contains only the exact full session ID,
not unstable connection/session indexes. The private GHoPO code and template are
verified in place, running only an isolated session-bound VBS and native helper.
No private workbook or data is copied to the repository.

TB7000 only: native Save As automation checks the HWND of the reserved SAP
main window and the chain of Windows dialog owners immediately before fill/save.
If SAP creates a native ownerless Save As, the exact disabled reserved main
window, the single Select Spreadsheet modal belonging to it, and identical
Windows thread/process must all match. File path, suggested XML filename and
known form controls are rechecked before Save; unrelated dialogs and global
uniqueness are never accepted. The exact saved/unchanged job XML is closed when
needed to unblock SAP; unrelated Excel workbooks are not closed. This must be validated with a real
non-posting test on the supported SAP GUI frontend before publication. The
configured GHoPO root must be supplied via the existing approved private
environment; this package does not choose or set a system-wide path.

## Signed runtime files

- tb-live/Prepare-TbSessionOverlay.py
- tb-live/Run-ManagedTbLiveAdapter.ps1
- tb-live/TbSessionBinding.vbs
- tb-live/Test-TbSessionBinding.vbs
- tb-live/TbParallelCollector.py

All five must be included and integrity verified in the same signed candidate.
The standalone VBS preflight reads an already reserved session (no navigation,
CreateSession or writes); 0 means ready, 75 means unavailable. Supply the
existing TB_TEST_SID, TB_TEST_CLIENT, TB_TEST_USER values from the trusted local
profile with SIG_ACTIVA_SAP_SESSION_ID. Optional --capture-window returns only
the HWND for the TB7000 native-dialog check.

## Offline verification

`python -B scripts/desktop-agent/tb-live/test_tb_session_overlay.py` (Windows
Script Host fake COM test included). Synthetic tests cover a reserved session
amid arbitrary others, exact selector, same-profile wrong ID, wrong identity,
modal, HWND mismatch, bounded Busy, missing session, malformed ID, signed
preflight/source parity, original-source digest rejection, and owner-chain
isolation. No real SAP COM object is opened.

On the pinned local baseline, two code-only overlays were independently built;
the Adib isolation transform executed on its verified source (not against SAP).
All generated PowerShell, Python and VBScript parsed, with a leading Quit on
VBS test copies so their SAP entrypoints were never executed. Managed adapter
synthetic request with no reservation returned 75 without creating a workbook.
Live accounting extraction, golden result parity and actual native HWND dialog
ownership are still release gates. No real SAP extraction, job submission,
database update, posting or OTA promotion is implied by these tests.

TB 7000 M1 creates its own blank XLSX in the job evidence directory. The child binds that exact workbook file moniker and matching Excel HWND, waits up to 20 seconds for readiness, snapshots existing Excel process IDs, native worksheet handles and hashed workbook identities, then uses the Windows native Excel worksheet object model to capture only a uniquely new unsaved SAP report in a new window with a new identity. SAP may reuse an already-running empty Excel process. Existing workbooks are never captured or closed; inaccessible existing Excel instances are excluded. It performs a single bulk Value2 copy into a new workbook and runs the pinned fiscal validator before closing the identified SAP report. The existing parent owns and closes only its own blank workbook; no manual template opening or general active-Excel lookup is needed. TB 2000 uses the same Native Excel capture with its pinned Adib S_PL0 selectors.
The snapshot uses indexed COM enumeration, recording old workbook identities
and native handles. An EXCEL7 placeholder with no workbook Parent is recorded
separately and is never closed; only a uniquely new unsaved report window that
passes the fiscal validator and unchanged native identity check can be closed.

At the end of each FBL split lane, the same signed native Excel helper scans all three exact completed export filenames up to four times for delayed Office opens. It closes only saved exact XML workbooks with matching DONE/save-ready markers; unsaved edits and other workbooks remain untouched. The file on disk is not altered.


### TB 2000 November 2026 acceptance (31 December 2026)

Read-only SAP pilot from a reserved primary, with a verified job-owned
secondary: all four inputs completed, native M1 capture validated and closed
the exact Excel report, the secondary released at 34.796 seconds, primary
completed at 41.218 seconds; full Adib workbook completed in 62.693 seconds.
The seven-sheet workbook passed the original output and source validation;
all seven sheets matched the recovered first-pilot workbook in cached values
and formula representation. Against the earlier November baseline, all 510
existing TB GLs matched; the fresh SAP extraction included one additional GL.
The three CC groups matched all 196 prior GL rows, and the six non-TB sheets
matched the baseline cached values. No production upload or posting was made.
The 7000 accounting rules and existing extraction task set are unchanged;
7000 regression tests must still pass before release.
