# Audit newly observed TB2000 GL evidence locally

This tool is read-only and emits a proposed INCLUDE with cell references, not
an authoritative accounting or database change. Provide only an owner-only
workbook and checkpoint receipt independently authenticated against the
original Stage job. A workbook plus self-generated receipt is not provenance.
Take the catalogue of exact accepted workbook subgroup labels, target nature
codes and approved PASAR Derivatif references from independently verified
master metadata.

Pass missing source+GL pairs from the compact engine's controlled trace,
not all worksheet cells. The tool checks scope, original workbook digest,
unique native rows and exact recognized formulas in the Adib layout. It will
not classify an unfamiliar layout or guess by account prefix. Review any
ambiguous/unsupported entry without changing the accounting amount.

Run the standalone no-data checks with
`python -B ops/tb2000-form-pilot/adib-evidence/test_tb2000_adib_evidence.py`.
No SAP access or network is used by the fixture.
