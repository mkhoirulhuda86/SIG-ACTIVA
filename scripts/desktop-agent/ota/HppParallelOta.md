# HPP: CKM3N with two SAP GUI sessions

- COOIS remains a single read-only run. The HPP engine keeps the existing period, plant filter, order deduplication, unit conversion and fixed-point payload checks.
- CKM3N reads each unique material and valuation plant once. Two isolated SAP sessions take work from one queue. The existing SAP session is not reused for CKM3N. Navigation, input, view and result waits require the session to be idle and the expected control to be available.
- Any failing item or incomplete batch blocks HPP output. The runner does not retry SAP automatically, does not substitute a partial result, and only closes test-owned sessions after they become idle. Its existing job publication policy is unchanged.
- The managed runner uses the approved local Python/pywin32 runtime already configured for the Desktop Agent; this package does not contain credentials, SAP data or Python installations.
- Schema 3 packages comprise the five prior managed Settlement paths and all five HPP paths, with signatures, exact per-file hashes and rollback to the previous slot. Build from a reviewed Git commit. Do not remove the queue gate or alter the original local runtime files.
- An already installed schema-2-only verifier rejects schema 3. A separately reviewed trusted updater migration is required before offering this application package; the application ZIP must not carry or overwrite the updater/trust files. Until an approved migration path exists, leave the existing production runner untouched.
- Live validation to date is CKM3N read-only (September 84/84, October 87/87, November 90/90 matching historical serial price and currency); it is not an end-to-end managed HPP job, signed production installation or publication.
