# TB_WORKBOOK / Company 7000 mature-source controls

This is a source-validation change only, for the Desktop Agent manual-workbook mode. Do not merge/release until the manual upload queue and final calculation acceptance are integrated and tested. The legacy web calculation must not be used as a fallback. Native SAP extraction remains strict and unchanged.

## Rules

- Original immutable workbook digest, company and fiscal period must be pinned to the job. The final TB and GHoPO fiscal periods must match. Stale CC headers are accepted only after explicit confirmation bound to this digest. Unknown/ambiguous covers remain blocking.
- Debit is retained as original reported evidence. Only a distinct final-workbook control can substantiate an intentional blank of internal 97xx accounts: CC_PROD group 6 is matched GL-by-GL to Rincian prod; WHRPG primary cost is matched to the GHoPO electricity reference and both helper totals (rupiah/thousand rupiah).
- CC_ADUM contiguous GLs immediately after the final Over/Under footer are accepted only if unique, independently matched to Rincian by umum and exactly close the original Debit. Credit section is never imported. For SAP_RAW only the original strict Debit applies.
- Source control proof (raw and mature) must be included in job evidence, not persisted as fabricated debit rows or used to silently clear a blocker. Caller of validateMature7000WorkbookSources must persist it alongside the compact result; archived source is original bytes, not rewritten.

## November 2026 R1 regression (user-confirmed final workbook)

- Production upload 51 / period 45 (7000, November 2026), original SHA-256 b6013fc6b633b4c39ddde39c27a9819ff0daf46878321c23ea54b0eba01846c2. Header period 10 is a template remnant, and all 472 blank 97xx balances are intentional per user confirmation.
- CC_ADUM rows 110–112 were omitted by first-Debit parser: 63230004 = 0; 64220005 = -2,125,000; 67110002 = 14,900,000. After restoration detail = Debit 10,193,630,107. The latter two explicit Rincian ADUM classifications map to N07 effective November. These source rows and mappings have been recovered in production in audited transactions; no original workbook or other period edited.
- CC_PROD 128 GL6 in actual source agree with Rincian per GL, 265,291,324,888; raw detail 264,892,334,884 versus original Debit 337,893,779,426 (difference -73,001,444,542). Do not fabricate the internal amounts or treat the stale Debit as final.
- WHRPG primary cost 4,405,320,457 = independently re-summed I26 and J26 * 1000; GHoPO electricity references J26. Raw Debit 4,506,185,096 (difference -100,864,639). Do not add the post-Credit duplicate.
- CC_PASAR remains strictly reconciled.
- Pure controls tested on original R1 extracted source rows plus synthetic negative cases (same aggregate but wrong GL, blank primary GL, missing/mismatched WHRPG proof, duplicate appended GL). Workbook has not been committed.

## Calculation acceptance still required

The current manual web upload uses legacy server calculation, including July coal references H10/H18; November final workbook uses H14/H22 and I14/I22. Keep calculation blocked until the unified desktop engine runs from WB source and validates all natures and group totals against independent GHoPO/DERIV. Existing native-only KOB1 proof for November is not available in the mature workbook (no DMO Approved Inputs/DMO_SAP_SOURCE sheets), so use verified mature worksheet/formula lineage, not fabricated raw SAP evidence.

- R1 HPP basis: group 5 less mortar/building = 477,937,777,242; workbook HPP adjustments GHoPO L3 +1,638,471,985 / L6 -22,323,499,563.813645 IDR; final HPP = 457,252,749,663.19 IDR. The L3 correction affects Bahan Baku and L6 affects Bahan Bakar Lainnya (as well as HPP basis), not an arbitrary residual. Verify formula links, avoid double application.
- Expected final R1 totals (IDR): HPP 457,252,749,663.19; ADUM 11,225,239,828; PASAR 12,469,414,657. Coal references: H14+H22 89,959,086,503.55; I14+I22 31,445,095,290.63.
- DERIV must follow actual workbook only from April 2026 onward; no fabricated derivative amounts or missing-sheet error for earlier periods.
- Route uploaded TB original storage to desktop only (waiting queue when offline), pass immutable source digest and explicit mode; do not re-run an existing server parser or change original workbook. Persist compact validated result and auditable source controls, with exact source download intact. Verify October regression and November R1 actual Desktop Agent end-to-end before promote, including duplicate retry/idempotency.
