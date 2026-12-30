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
clear, and refuses an unexpected modal or non-home initial screen. It never
creates a new session or closes another session. The worker releases the lease.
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

TB2000: CC native exports and the exact original Adib M1 Financial Statement
runtime (after the installed Excel ownership/isolation transform) are bound to
the reserved session. TB7000: M1, CC, Clinker/CKM3N, COOIS/KOB1 and FBL3N use the
same reserved session; M4 statistics and assembly remain offline calculations.
For KOB1, the job-local sap_session.txt contains only the exact full session ID,
not unstable connection/session indexes. The private GHoPO code and template are
verified in place, running only an isolated session-bound VBS and native helper.
No private workbook or data is copied to the repository.

TB7000 only: native Save As automation checks the HWND of the reserved SAP
main window and the chain of Windows dialog owners immediately before fill/save.
Unknown handles, broken/cyclic chains and dialogs belonging to another session
do not qualify, even if globally unique. This must be validated with a real
non-posting test on the supported SAP GUI frontend before publication. The
configured GHoPO root must be supplied via the existing approved private
environment; this package does not choose or set a system-wide path.

## Signed runtime files

- tb-live/Prepare-TbSessionOverlay.py
- tb-live/Run-ManagedTbLiveAdapter.ps1
- tb-live/TbSessionBinding.vbs
- tb-live/Test-TbSessionBinding.vbs

All four must be included and integrity verified in the same signed candidate.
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
