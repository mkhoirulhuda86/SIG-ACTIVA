# OTA transport framing and diagnostic recovery

The artifact response can be delivered as identity-encoded, chunked HTTP without `Content-Length`. The transport accepts a missing header, but still rejects malformed or conflicting headers, non-200 status, wrong MIME, compression, overlong, truncated or altered payloads. The signed manifest's declared byte count and SHA-256 must both match before any local stage. RSA signature, local scope/pins, anti-rollback, server reservation/arm, startup proof and rollback remain unchanged.

Each failed supervisor exception (or successfully received artifact with no length header) writes at most one sanitized record, `ota-last-diagnostic.json`, in the existing local state root. It contains timestamp, fixed phase and allowlisted code only; no token, proof, response body, path, or arbitrary exception text. A diagnostic write failure does not authorize, block, or alter OTA state. Absence of a record is not proof of success.

## Existing Windows installation maintenance

These three installer-owned files are not part of the five-file Settlement OTA slot. Use the separately authorized, authenticated bootstrap maintenance procedure, not a manual edit of a signed runner slot:

1. Independently verify the exact approved merged source revision and three file hashes. Have the trusted publisher sign the maintenance manifest binding the exact installed baseline hashes and target hashes, channel, device/install scope, and source commit. Verify against the installed publisher key. Do not change publisher or executable identities.
2. Confirm server and local job queues are idle, no activation journal or armed attempt exists, and gracefully pause/stop the worker through its existing control. Wait for the worker and its one-shot updater to finish; no force kill, no SAP screen check.
3. Preserve the current three bootstrap files and local profile in protected backup storage. Verify the backup matches the signed maintenance baseline. Replace only the three reviewed files; update only the profile's `OneShotDriverSha256` pin to the independently verified signed target hash. Keep all other profile fields, pairing, catalog, signed slots, pointers, SAP data and rollback state unchanged. If any check fails, restore the exact originals before restarting. Recheck all hashes and run the Windows offline fixtures and profile preflight.
4. Resume using the existing start action, let the ordinary authenticated OTA claim, download, stage, arm, verify and activate. Do not write the current pointer or server status manually. Confirm the new signed slot, actual heartbeat and all managed file hashes; preserve the previous slot for rollback. If it fails, read only the sanitized diagnostic and investigate; do not release SAP postings or bypass the controls.

This repair is not proof of the specific production HTTP failure until an actual verified update succeeds. The safe transport fixture proves the previously rejected chunked framing case; no real SAP credentials or transactions are used in tests.
