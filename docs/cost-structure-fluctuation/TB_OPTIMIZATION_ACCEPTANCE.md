# TB optimization release acceptance

Mandatory contract for Kelola TB: TAM, UI/UX Pro Max, global SIG design, efficient IO and accounting integrity.

## Original workbook
- Store exact original XLSX/XLSM bytes in private Supabase Object Storage, with immutable unique keys. Never reconstruct a source workbook from DB rows or overwrite a committed version.
- Verify size and SHA-256 of stored bytes before acceptance. Persist hash, size, provider/key, original filename, company, period, version, uploader and timestamps in PostgreSQL.
- Every retained version has one-click "Unduh TB asli" via existing authorized endpoint and short-lived signed Storage URL. Preserve original filename/extension safely; distinguish generated exports. No full workbook bytes in DB or Vercel download proxy.
- Preserve formulas, sheets, styles and macros through byte-for-byte equality. Verify actual downloaded hash independently during acceptance and scoped audits, not on every normal download.
- Preserve all retained historical references. Identical hash is PASS, not a new version. Different candidate requires successful validation and authorized replacement; failed candidate cannot replace active data. Protect finalized periods. Cleanup must never delete referenced objects.
- Keep normalized data, mappings, calculation results and necessary audit evidence in DB. No binary/base64 duplication. Do not remove raw JSON until recovery, reconciliation, lineage and export parity are proven. Missing/corrupt archive must be clearly reported, never silently replaced by reconstructed files.

## Release tests
1. Upload XLSX and XLSM fixtures, download from actual authenticated UI, compare independent SHA-256 and size with input.
2. Verify retained old/new versions, duplicate PASS, failed candidate and replacement confirmation, finalized protection. Destructive cases only staging.
3. Test unauthorized access, expired signed URL, wrong scope, missing object, hash mismatch and storage timeout; private bucket and no leaked credentials.
4. Verify historical manual archives (7000 Aug/Sep 2026 IDs 48/49 and representative 2000 periods); production read-only.
5. Confirm download uses metadata lookup and redirect only. No full raw-row scan, DB blob, or server proxy.
6. Golden accounting parity for both companies; no lost audit evidence, dynamic permitted periods; deterministic auto-recovery with audit trail; only genuine blocking mapping exceptions; authorized finalization.
7. One primary action, context reuse, clear next step, technical details collapsed, accessible responsive controls and global design tokens.
8. Measure before/after query counts, WAL, actual workload IO and UI response. Skip unchanged writes, avoid full raw reads for status, deduplicate polling, preserve agent presence and lease/revocation semantics.

Baseline 2026-12-15: IDs 48/49 have private objects present, size 4357273/4237791 bytes matches stored metadata; SHA-256 recorded. Existing signed download route confirmed by code inspection. Independent byte/hash download test not yet run. This document specifies acceptance, not completed implementation or test evidence.


## Approved architecture: Unified TB Processing Engine (2026-12-15)
Two input adapters, one versioned accounting engine and one authoritative result contract. Desktop-first processing for both routes; compatible server fallback only when validated to the same contract. No mandatory extra user steps.
- SAP_RAW: retrieve source reports using approved SAP scripts, normalize raw rows, build TB and supporting worksheets using existing validated company-specific rules; apply required adjustments exactly once, produce standard engine input and preserve source lineage.
- TB_WORKBOOK: upload completed original workbook to immutable private Storage; enqueue a scoped job, agent downloads using a temporary authorized URL and verifies SHA-256. Detect supported workbook layout and fiscal scope from evidence, read mature TB and supporting data directly into standard engine input. Do not re-run SAP extraction, TB construction, or adjustments already embedded in the workbook. Where the workbook has separate or incomplete adjustments, follow validated accounting rules, not guessed defaults.
- Input contract: company, fiscal year/period, source type, workbook/source digest, normalized GL codes and amounts, cost center/source, supporting data, adjustment provenance and applied/pending state, rule version and pinned mapping/adjustment master digests. Reject ambiguous lineage or period mismatches; attempt deterministic recovery first; request user input only for real accounting decisions.
- Shared core: reuse approved 2000/7000 calculation policies and deterministic mapping, reconciliation and integrity checks; consolidate duplicate server/desktop modules only after parity. Existing desktop-workbook.ts and compact-engine.ts provide a baseline, not proof of complete cross-route equivalence. Preserve SAP raw-to-TB construction as a separate adapter. No double application of DMO/GI/manual adjustments or derived amounts.
- Shared result: GL-level results, group/nature totals, reconciliation controls, audit evidence and version/hash metadata. Archive source workbook, generated TB (for SAP) and necessary raw evidence separately with lineage. Manual original workbook remains downloadable byte-identical. Postgres stores compact operational results and required evidence, not redundant full workbook contents.
- Server validates scope, authorization, source/master/rule hashes, financial control totals and result consistency; stale master requires safe rerun, no silent acceptance. Idempotent job identity and leases prevent duplicate active results across agent/server fallback; preserve finalized records and replacement confirmation.
- Golden parity: paired SAP raw and corresponding mature TB workbook for each company and multiple periods, including previously corrected Agustus/September 7000. Same economic input and mapping/adjustment versions must produce identical GL, nature, group and company totals (Rp0 difference); explicitly test embedded vs pending adjustments, new GL, legacy workbook layouts, absent agent, corrupted archive and exact original download. Do not require identical file hashes across different source formats.
- Release only after staging end-to-end, accounting parity, resource measurements and UX acceptance. This section records an architecture decision, not a completed engine migration.
