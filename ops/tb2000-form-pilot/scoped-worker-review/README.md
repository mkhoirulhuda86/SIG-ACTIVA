# TB2000 V29 self-contained code audit export
Complete Windows runner, scripts, independent scope/capture/form verifier, pinned unchanged helpers, manifests and existing portable Engine 1 CJS. This contains no private runtime, Excel template, credentials, job files, database URL, deployment config, transaction amounts, Stage pairing, or native output. The engine binary is the exact pinned existing artifact; source repo commit 749335e2fff892119377b1ab4eeca9852420e62c with Build-Tb7000DesktopEngine.mjs and Bundle-Tb7000PortableEngine.mjs. engine-portable-manifest scope label is descriptive only, not a capture grant. The executable imports no DB client. No tooling or build is required merely to review this folder.

One private digest used solely by the dormant V26 lane has been redacted so that old lane fails closed. Runner code therefore has its own audit source digest and regenerated files.json; there is no change to the V29 flow. Original V29 remains intact on the PC. Use the new V29 launcher only, supplying typed FiscalYear/FiscalPeriod, pinned private Adib root and Python/Node runtime. Without an Origin or Run, only offline preflight is attempted; no active worker. An immutable approved Stage origin and paired device are needed for future launch. Never copy secret config into this folder.

The original private Adib native report accepts months 02–12 and defines both financial statement ranges within the same fiscal year: PAR_02/PAR_03 = 1..N, PAR_04/PAR_05 = 1..(N−1). January explicitly has no configured opening-balance source. Do not infer December, zero, or period 0 as the correct historical January baseline. Separate validation and approval are required.

The existing sealed private Adib processor contained an August 2026 fixed-total regression gate. The supplied engineering-tests/Derive script verifies all immutable original source hashes, removes only that gate in a different local root, and re-pins the successor; it does not export the original contents or numbers. The original manifest approval is supplied out-of-tree. Historical test tooling reads the sealed original locally and does not run during live capture. Retain all other source normalization, CC subtotal, reconciliation, and mapping controls. Code-only export is not production approval.

In Git, the pinned generated CJS is intentionally omitted, not replaced.
Assemble the candidate with the same existing portable artifact on the
authorized Windows PC and verify its SHA-256 using files.json before any
catalog creation. Audit tests do not need that executable. Preserve the
original script bytes (including line endings); the source manifest guards
the exact bytes, not the spelling of this documentation.

The optional recovery switches accept only a pinned plan for the original
signed form and already captured workbook. Offline recovery performs no
SAP COM, no normal poll and cannot claim a new capture. It creates a separate
write-once repair manifest and retains the old captured workbook, form and
master bytes. See the Stage additive recovery runbook for server controls.
