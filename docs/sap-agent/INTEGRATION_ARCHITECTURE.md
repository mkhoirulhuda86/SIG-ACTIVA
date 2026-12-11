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
