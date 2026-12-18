# Promote one OTA payload
Build only once from the shared reviewed commit using exact reviewed code paths: `python scripts/desktop-agent/ota-release.py build --root <source> --out <artifact.zip> <paths...>`. Pin that SHA to the same commit and preserve exact ZIP as immutable release artifact. No configuration, enrollment, URL, private key, channel, or rollout state inside the payload. Keep real environments distinct solely by deployed configuration and detached authorization.

Preview uses the shared runtime revision and staging configuration. Seal the retained archive with `seal --payload <artifact.zip> --expected-sha256 <recorded digest> --channel staging --key <offline-stage-key> --out <fresh-stage-dir> --sequence <n> --version <v>`. Each agent trusts its respective pinned publisher. After Preview acceptance and explicit Production decision, use that same ZIP with `--channel production`, explicitly authorized identical digest, and distinct offline Production key; no rebuild. Production and staging seals have different IDs/signatures/validity dates and can differ in control-plane sequence if required by anti-rollback. Only detached manifest/signature, private upload location, environment manifest registration and public trust pin change. Publish the immutable verified bytes to the existing private bucket using the per-environment release ID and expected SHA. Verify upload against approved digest before enabling. Do not reuse staging scope, pairing, credentials or trust configuration. CI inputs: exact shared commit, allowlist from that commit, archive SHA and Preview acceptance recorded against SHA; Production consumes these, never invokes build again. Private keys stay outside CI unless an approved signing service is later supplied.

Existing Windows environment-specific launcher/profile/token must remain OUTSIDE the signed ZIP. Existing staging inert ZIP cannot be promoted because it used a synthetic worker; create one compatible real artifact first. For a pure switch of proof-tested public assets where current Production install still lacks the updater, installing this release record is not itself installing the updater. Production rollout must occur after the missing bootstrap and live migration gates are addressed. No duplicate app/source stack, no configuration baked in.

### Shared server deployment settings

The same app code accepts only the exact SIG Activa Production alias on `main`, or the immutable Vercel Preview origin on the reviewed OTA branches `feat/desktop-agent-ota-promotable` and `feat/desktop-agent-windows-oneclick`. Set the same environment variable names, with separate values: `SIG_OTA_ENABLED`, `SIG_OTA_CANARY_DEVICE`, `SIG_OTA_SIGNER_ID`, `SIG_OTA_SIGNER_PUBLIC_KEY`, `SIG_OTA_DEVICE_PROOF_PUBLIC_KEY`, `SIG_OTA_RELEASE_CATALOG`, `SUPABASE_URL` and `DATABASE_URL`. Keep OTA off until each environment has its own private signed catalog and the intended enrolled device. Preview may use Vercel Deployment Protection; the application does not add a Preview login bypass. Both call the same OTA paths and verify the same worker proof/lease contract.

### Single-agent pilot prerequisites

Take an inventory of the existing OTA schema first. Use the same vetted migration files
`lib/desktop-agent/ota-pilot-foundation.sql` then `lib/desktop-agent/ota-paired-enrollment-migration.sql`
through the Supabase migration ledger; do not apply historical Prisma migrations.
These files add no release or target records. Verify ordinary queue/claim behavior with
no enrolled devices before enabling OTA. The in-memory PostgreSQL CI case proves an active
settlement blocks arming, while an armed or uncertain outcome blocks new work admission only
on the associated agent. Queued work and result reconciliation remain available.

For a single agent use its existing paired ID via `SIG_OTA_CANARY_DEVICE`; leave fleet mode off.
Set `SIG_OTA_BOOTSTRAP_RELEASE_ID` only to the approved seed already verified by the signed
catalog, with a different approved update release/sequence for the live test. Do not replace
an unmanaged install or alter pairing without a verified migration and rollback. Take a
program backup, keep user-specific configuration in place, and obtain signing through the
approved publisher process only. Do not infer trust from an unregistered ZIP in storage.
