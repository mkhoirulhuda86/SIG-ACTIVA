# SIG Activa SAP integrations: desktop-first

Use the existing SIG Activa Desktop Agent and shared queue for SAP integrations.
SAP jobs stay in one active runner so exports and postings cannot collide.
A lost SAP session does not lose the job: wait for login and report the state.
No credential, raw workpaper, or SAP export goes in the repository.

| Desktop Agent | SIG Activa |
| --- | --- |
| Execute allowlisted SAP steps for the job scope. | Authenticate request/device; issue scope, approved data versions and job lease. |
| Parse, deduplicate, reconcile, and prepare accounting results locally. | Validate scope, versions, reconciliation and integrity of the compact result. |
| Keep worksheet formulas and compressed source evidence available for traceability. | Store the ready-to-read result once; serve report, exceptions, drill-down and links to private evidence. |
| On an authorized write workflow, carry out only its approved SAP operations and report outcomes. | Enforce the workflow's existing approval and authorization rules. |

Separate jobs and results by company, period, and module. Use deterministic mapping and
engine versions, exact decimals, immutable run history, and content digests to make retries
idempotent. Raw files must not be parsed or expanded into operational database rows in the
normal desktop path; an explicitly chosen legacy import remains a fallback until parity passes.
For projects where audit retention is needed beyond the local disposable folder, archive
compressed evidence once in an approved private store; don't make the dashboard load the archive.

Before switching any module: compare output by business key with the accepted report, preserve
independent reconciliation controls and clear pending vs complete states, verify a repeated job
does not rewrite unchanged results, and benchmark actual staged request size, database writes,
and dashboard latency. Do not claim a staged fixture measures production Disk I/O.

## TB 2000 / 7000 release criteria

A TB run has two outputs from the same company, fiscal period, and revision:

1. Validated compact results for Cost Structure and Fluctuation Analysis, with drill-down
   from category and subgroup to the contributing G/L and source. Compare by G/L against
   the accepted Excel for each company; a matching grand total is not enough.
2. The complete original Excel workbook produced by the Desktop Agent. Offer **Download TB**
   in SIG Activa's TB run history by company, period, and revision. Preserve all sheets,
   formatting and live formulas; the download is not a summary or a regenerated workbook.

Store the original once per run in approved private object storage, outside operational
Postgres and outside the dashboard request path. Verify it belongs to the same run as the
compact result, and check user authorization before download. A retry must not create a
duplicate or replace another revision. A run with a missing workbook is not complete.
Review candidates from an isolated preview do not count as live or as finalized TB.
End-to-end verification includes downloading both workbooks from SIG Activa and comparing
their sheets, formats and formulas to the original Desktop Agent files.

### Manual adjustments and downloadable revisions

Saving an adjustment selects category and subgroup and recalculates the period immediately
without a second reviewer. Never edit or regenerate the archived original in the web app.
The intended follow-up job must use the last validated workbook as its baseline, without
re-querying SAP, and ask the Desktop Agent to publish a new workbook revision. Preserve
the source sheets, expose the adjustment in traceable formula inputs per subgroup, and
verify Excel and SIG Activa agree per affected subgroup and GL (when supplied), as well
as on overall totals. Keep the old file in history; never present it as the current adjusted
file. If adjustments exist but no validated revised file exists, the available artifact is
explicitly labeled as the original before adjustments.

The original archive preview uses a private bucket in the isolated staging project and is
off by default. The authenticated worker writes directly using a single-key no-overwrite
upload URL; before recording the review candidate, SIG Activa checks the archived bytes
against the digest already pinned to the compact packet. A short-lived signed download URL
is returned to authorized users only. No storage secret is passed to the worker or browser.

In the isolated revision pilot, a save with a ready, validated original produces a job on the
same device and queue (an offline SAP session does not block that job). Repeated saves with the
same approved snapshot reuse the job. When a newer adjustment arrives before completion, stale
output cannot become the review candidate. The revised Excel opens on **TB Revisi SIG Activa**:
the subgroup values, group subtotals and company total show the effective snapshot, with live
formulas and the approved adjustment ledger. Every original worksheet part is preserved unchanged
and remains available as evidence; original summary tabs are not relabelled as revised. Keep the
feature behind the preview flag until native templates and Windows worker are verified.
