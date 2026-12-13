# Offline TB 2000 metadata recovery in Stage

This route is not production behavior. It targets a single already-failed, captured, form-approved Stage job whose output was rejected before any archive was prepared. It does not enqueue another SAP extraction, change the capture, recreate the form, overwrite an existing result, or edit the original database compact plan. It requires independently verified, same-period additive mapping/CoA metadata, with no changes to existing rules, natures or the approved adjustment baseline. The original workbook and old engine manifest must remain on the paired device.

Use the existing authorized Stage account/device and TB 2000 Stage pilot configuration. The existing scoped role needs no new grants. To arm exactly one previously failed job, the Preview deployment needs all explicit values:

- `COST_TB2000_FORM_ADDITIVE_RETRY_ENABLED=true`
- `COST_TB2000_FORM_RETRY_JOB` (original UUID)
- `COST_TB2000_FORM_RETRY_PRIOR_MAPPING` and `COST_TB2000_FORM_RETRY_APPROVED_MAPPING` (distinct canonical desktop-master mapping digests, including directory/natures)
- `COST_TB2000_FORM_RETRY_SOURCE_SHA256` and `COST_TB2000_FORM_RETRY_INPUTS_SHA256` (original capture and form digests)

Original requesting PREPARE operator, same origin, empty body, failed reason INVALID_OUTPUT, no running or queued work on the paired device, no prior recovery or output. The failure must be less than two hours old. Invoke the existing `retry-failed-2000` endpoint once; it records only the authorization in summary. The existing offline TB 2000 resume-only recovery worker takes a fresh lease and rebuilds the verified in-memory master from Stage on claim, archive preparation and completion. It must use the exact original workbook and form, a separate exclusive retry manifest, and the normal compact/archive verification. No capture or defer/requeue is allowed. Success remains Stage REVIEW, not publication. If time, scope, source, active master, role, device, proof or state differs, stop instead of resetting the job. Remove the explicit recovery activation after use.
