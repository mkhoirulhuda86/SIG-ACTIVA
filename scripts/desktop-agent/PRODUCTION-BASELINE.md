# Desktop Agent production baseline

Source snapshot for the existing 1.0.8 runner, with the currently installed multifile-aware updater and serial Settlement TXT-only fix. This baseline does not enable parallel KOC4. The active runner source is the verified slot; the remaining sources come from the external Windows runtime, including the active Settlement bundle.

The repository uses a portable Settlement adapter path instead of the installation's versioned directory. Machine configuration, user identities and credentials, keys, manifests, pairing files, catalog, schedules, release state, logs, packages, and SAP results are not copied. This is source parity, not a byte-for-byte clone of the PC. The pinned KOC4 VBScript is committed as exact bytes.

Run the Windows baseline CI before merging. Merging source alone does not change the installed desktop agent or publish an OTA release. Stage a new signed release separately after reconciling its branch with this baseline.
