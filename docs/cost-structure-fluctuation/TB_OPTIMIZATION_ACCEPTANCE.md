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
