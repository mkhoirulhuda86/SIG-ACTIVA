# Typed TB7000 local evidence and R1 renderer

These additive helpers are not installed in any current runner. They do not
launch SAP, upload data, change the production platform, or modify the existing
October/November paths. Scope and approval come from the exact authorized
job; March, April, June and September are test cases, not program exceptions.

## Worker integration

1. The Windows collector owns full native source acquisition, original
   manifest/build pins, source-window readback, validated normalized KOB1
   parser, exact native fiscal comparison, cleanup and SAP Easy Access.
   Its existing job root contains request.json, tb7000-native/verified-sap-capture.json,
   original module receipts and each original report. Use a pinned private
   profile with protocol 1, the Low/Medium material roles, the same fourteen
   report roles (including M1_TB and KOB1_COAL_GI) and expected selectors,
   observed company, module and date/item-selection behavior. This profile
   is installed locally and SHA256-pinned, not accepted from a job/form. Its
   optional noGi object pins the independently approved collector and plant.
2. The paired worker writes the server's authenticated form to the same job
   folder and invokes Verify-Tb7000ScopedEvidence.mjs, binding exact scope,
   profile hash, all original report hashes, KOB1 source and canonical form.
   Keep its output with that job. Both positive KOB1 prices are normally
   required. Only where a freshly independent native parser produced the
   same-scope all-movements MB51/KOB1 non-GI proof (and independent monetary
   M1 corroboration), pass the same-job
   dmo-no-production-gi-recomputed.json envelope:
   `{protocol,jobId,scope,rawFile,rawSha256,proof}`. The original raw MB51
   bytes must be unchanged, the completed native row count must reconcile,
   no 261 or 262 row may exist, and the full proof must match the signed
   form. The schema is not limited to a calendar month. An empty result, a
   net zero, no KOB1 line alone, or an M1 value without quantity is not proof.
3. The renderer receives verifier output only from the pinned local worker,
   the same authenticated form, its pinned profile, the original KOB1 TSV
   and a trusted parser re-reading that TSV. The injected parser returns the
   existing normalized DMO_SAP_SOURCE schema and raw SHA. A missing or
   inactive-looking Medium row is rejected unless the verifier authorized
   precisely that omission; then no fake Medium quantity or amount is placed
   in the worksheet. Both prices and any GI deduction are explicitly approved.
   Match month labels in both R1 coal blocks without positional fallback;
   preserve other months, retain live formulas and detach an unrelated
   previous GI deduction. Header current period and ordinary previous month
   must match independently. Opening-month calendar is supported, but
   January requires an independently verified fiscal opening comparator from
   the native collector; do not infer prior-year semantics from a label.
4. The worker still must integrate callbacks, recalculate the workbook and
   independently compare control totals, then preserve the original/source/
   revised artifact identities through scoped application review. Ordinary two-price is
   the default. Before enabling any one-price staged job, install and verify
   the separate default-off authenticated scoped proof route and SQL binding,
   and independently prove the native MB51/KOB1 reparser for the exact period. A local unit test does not waive
   those controls. Never reuse October omission evidence or a prior price.

The local regression suite uses synthetic schemas/values, includes ordinary
March, April, June, September and leap/common February, and checks absence
of unsupported opening-month inference. No real SAP values, private selectors,
materials or dates from financial records are packaged.

## Scoped portable Engine 1

The Stage runner passes the full Node verifier stdout in `compact-master.json`
as `tb7000ScopedVerifierReceipt` for its authenticated `scopedForm:true` job,
not the legacy October three-field receipt. The pinned renderer and Windows
recalculator must then produce the same-job `workbook.xlsx` and exclusive
`rendered-coal-receipt.json` with exactly
`{protocol,jobId,scope,captureSha256,profileSha256,sourceSha256,inputsSha256,workbookSha256}`.
The engine compares the seal against the real bytes and validates the typed
scope, canonical signed form, same-period native KOB1 report rows, approved
prices, month selection and expected formula caches before using them. Native
controls and all other financial reconciliation still apply. Under the no-GI
rule inherited GI must be detached from GHoPO, never carried forward. Scoped
form manual adjustments use the separate, fully verified `cost-revision.xlsx`
archive; the original assembled workbook remains the source. Receipt or scope
mismatches stop packaging. The historical October/November paths keep their
existing schemas and behavior.

Build from the repository root with dependencies already installed:

    node scripts/desktop-agent/Build-Tb7000DesktopEngine.mjs /absolute/new/compiled --scoped
    node scripts/desktop-agent/Bundle-Tb7000PortableEngine.mjs /absolute/new/compiled /absolute/new/portable --scoped

Pair the recorded launcher/executable hashes with the matching Windows worker.
This local build is not an installation, production promotion or actual SAP test.
