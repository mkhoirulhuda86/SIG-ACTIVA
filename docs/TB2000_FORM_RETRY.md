# Isolated Trial Balance 2000 form retry

A Preview deployment with the isolated TB staging database and the company
2000 form pilot may authorize exactly one original job with
`COST_TB2000_FORM_RETRY_JOB`. The operator must be the original requester
and retain Cost Structure preparation permission. Issue a same-origin POST
with no body to the job's `retry-failed-2000` action. Only an unpublished
terminal `INVALID_OUTPUT` failure, prior to any archive preparation, may
retry. Once claimed, the existing FORM_RESUME path opens the original
job-owned workbook, rechecks its byte hash, and never calls SAP. No new
account, job, period, adjustment or upload becomes active.

Leave both mapping pins unset for an immutable plan retry. If independently
verified effective staging mappings were missing in the original plan, the
operator may pin both `COST_TB2000_FORM_RETRY_PRIOR_MAPPING` and
`COST_TB2000_FORM_RETRY_APPROVED_MAPPING`. The retry reads approved effective
master data at the exact original fiscal scope and checks both pins. Only
additive COA and mapping rows are permitted. Revision, natures, baseline
adjustments and all original input data must stay unchanged. If a prior
mapping needs editing or replacement instead, this route does not apply.

No schema migration is needed. The job audit retains original failure
time/reason, requester, source and form hashes, mapping hashes, and retry
time. Removing the per-job Preview configuration disables further requests.
The staging retry and browser route have not been run against a live service
by this candidate; a successful SAP extraction alone is not acceptance.

The installed staging runner and its pinned workbook executable must both
support the retry protocol before queuing it. The paired runner advertises
`tb2000FormRetryCapable`. The claim carries only the validated attempt number,
original source/form digests and before/after mapping fingerprints. The
runner preserves `compact-master.json` and exclusively creates
`compact-master-repair-1.json`. It refuses if any package, workbook revision,
prior retry manifest or result already exists. The workbook executable
revalidates the previous and new mapping hashes and recomputes both form
digests before processing. Neither branch calls SAP during form resume.
