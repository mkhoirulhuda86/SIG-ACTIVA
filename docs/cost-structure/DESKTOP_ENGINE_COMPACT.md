# Desktop Engine 1: compact Cost Structure trial

The old path reads a whole Excel workbook and inserts physical source rows before resolving
mapping and running Engine 1 at the server. This change introduces a local candidate package;
it does not replace or change the live import, stage activation, or settlement/HPP queues.

## Local contract

- Call the existing calculateCompany2000 / calculateCompany7000, retaining period rules,
  adjustments and independent source controls. Input is an existing-job resolved manifest:
  identity (company, fiscal period and file/mapping/adjustment digests), resolved
  (company, locally resolved source lines, calculation inputs and control values),
  auditRows (compact independent SI/GHoPO/DERIV labels/values) and optionally
  coaDirectory (pinned IDs and 8-digit G/L codes, including manual correction G/Ls).
- Run locally: pnpm cost:agent:package <resolved.json> <existing-job-output-dir>.
  When supplied an optional third argument pointing to the source workbook, the tool verifies its
  SHA-256 and fiscal header and obtains independent audit rows directly from that local file.
  Without the workbook argument the command is for the resolved-manifest/offline path only.
  Computation neither contacts a database nor posts to SAP. Exact decimal strings are required.
- The output pairs a small, hash-pinned packet with compressed audit evidence. Physical row
  lineage, formula references, adjustment provenance, zero vs absent, and G/L leading zeroes
  are preserved; rollups combine only rows with identical natural keys.
- The receiver contract rejects changed source/mapping/correction version, scope mismatch,
  arithmetic tampering and failed controls. Ingest can use content hashes for deduplication;
  do not trust the same hashes simply because the request supplied them. Use the assigned
  job's pinned mapping/corrections and the actual workbook/artifact digest from its evidence.
- Engine 2 has a compatible projection for trusted, finalized active lineage, not for an
  arbitrary candidate. It uses the same Fluctuation reconciliation code and independent
  audit rows. New 7000 packages require explicit DERIV audit evidence; never infer zero
  from unfinished or missing workpapers. Existing historical runs are unchanged.

## Observations and exit criteria

A local synthetic CLI run grouped 30,000 rows across 120 G/L keys. The resolved JSON was
9,791,343 bytes; the compact package 33,532 bytes; full lineage archive 434,574 bytes.
These are fixture sizes, not measured savings for production Disk I/O.

The shared preview queue can pin a company/period-specific chart of accounts, mapping,
and corrections. A capable desktop runner locally parses and reconciles the workbook and
submits only the compact candidate. A read-only download presents the exact verified
packet. A job cannot switch to anonymous devices or use a revised master unnoticed.
The only database insert/update for the transport is to its isolated job row; physical
SAP source rows are not inserted and no Excel is uploaded. Raw lineage remains in the
desktop job archive; shared private audit archival is not yet connected.

Configure the locally allowlisted adapter and the catalog's engineEntry to the vetted
build-cost-structure-package.mjs in the installed checkout. Use its production dependency
lock and invocation from the same desktop worker; the app never provides an executable path.
COST_TB_COMPACT_ENABLED is off by default and requires the pinned preview-only staging
connection, verified least-privilege queue/account permissions, and a complete authoritative
master for the requested period. No administrator/production fallback is allowed.
A saved correction should schedule the replacement calculation automatically, with no extra
reviewer. Display its pending status until the agent returns a validated result. The current
accepted totals remain visible with their version; do not substitute a partial or stale job.
Connect the staged candidate to the approved active-run/revision flow before enabling the
existing Fluctuation repository to use the new projection. Keep Excel upload as fallback.
Compare the same approved month account-by-account with the workpaper, including HPP
formula sources and explicit DERIV; run a duplicate replay and a correction-only rerun.
Measure staged request size, rows written, bytes of WAL, and dashboard response time
before concluding that the warning is mitigated.
