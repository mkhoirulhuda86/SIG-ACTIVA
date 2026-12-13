# SAP FBL3N journal evidence · controlled pilot

This is a read-only add-on to the existing worker. No new Windows runner,
SAP posting, release flag, deployment change, automatic retries, or production
schema update is implied by building or merging this source.

- **Trigger:** only a newly finalized, active SAP TB with a finalized prior month.
  The paired device stages work on poll; the job is pinned to both runs and
  versions. HPP, TB and Settlement keep priority and share the SAP slot.
- **Coverage:** signed variance; target 70% at group, nature and journal level.
  General administration and taxes/insurance remain required. Saved user
  commentary is untouched. SAP “verified” means the compact item breakdown
  matches both TB balances and the threshold; it does not prove a business
  cause or reversal from text alone.
- **Scope limit:** the first gate accepts direct, unshared GLs only. GLs shared
  across HPP / ADUM / PASAR and formula allocations such as OA require a
  maintained, independently verified cost-center / allocation scope. A
  company-account total is never attached to an arbitrary subgroup.
- **Windows:** ship only the three code files, not local exports. A local
  catalog entry named `COST_TB_DOCUMENT_EVIDENCE` requires `mode: SAP_LIVE`,
  installed absolute `pythonPath`, and a `hashes` object with the SHA-256
  of `collect.py`, `normal_save.py`, and `Export-DocumentEvidence.vbs`.
  Do not overwrite an installed agent's local overlays. Use unique filenames,
  check exact SAP report and counts, and keep Excel cleanup limited to the
  known saved output file only. If Excel does not expose that workbook through
  COM, cleanup is not considered proven. Never accept security or overwrite
  dialogs. Raw data and free text remain on the PC.
- **Activation:** disabled by default. Verify approved schema and device,
  then `COST_TB_DOCUMENT_EVIDENCE_ENABLED=true` and an exact UTC timestamp
  `COST_TB_DOCUMENT_EVIDENCE_FROM`. The existing archive/device gate also
  applies. In Preview, the analysis panel is read-only and never dispatches
  real production SAP jobs. Roll back by disabling the feature before changing
  the worker, preserving stored audit evidence.
