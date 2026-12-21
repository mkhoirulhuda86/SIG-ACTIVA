# Desktop Agent release candidates from main

Changes to the currently managed OTA application files on protected main run
Windows regressions and build an unsigned artifact for that exact commit. The
receipt binds source Git objects and the entire ZIP. Unrelated web changes do not
build an OTA package. The five-file payload is the format already supported by
the installed Settlement OTA updater. HPP and new managed modules require the
separately reviewed generic updater.

Production publication is not enabled by this workflow. The production
publisher key is non-exportable in Windows custody; do not store it as a GitHub
secret or run arbitrary repo workflows on that workstation. A separate trusted
publisher must verify the successful main workflow and immutable artifact, reject
stale builds, allocate version and sequence once per payload, sign with the
approved key, and prepare the approved delta plan for the installed baseline.
Then it can place the ZIP in private storage and publish the signed descriptor
through an authorized catalog integration. No unsigned artifact is an installable
release. The user retains the Update button, queue guard, restart proof and rollback.

## Live catalog handoff (review before enabling)

With the private migration applied and SIG_OTA_LIVE_CATALOG enabled once, the
control panel reads vetted candidate records from the database. It only offers a
version to a paired device after the publisher records that the exact signed
delta plan has been staged for that device and its currently verified baseline.
There are no manual release IDs, installer ZIP uploads, or per-release Vercel
deploys. The operator sees the installed and offered versions and presses Update.
Signing an application package does not start it; queue, process proof and
rollback continue to apply.

The independent publisher uses validate_trusted_ota_artifact.py on metadata it
fetched itself from GitHub and the immutable artifact ZIP. Resolve the latest
eligible managed-runner commit on protected main independently (not the latest
unrelated web commit). The check rejects PR/fork/non-main builds, stale or
different commit IDs, wrong workflow, edited ZIPs, and out-of-scope files. It
does not run any code from the candidate or sign it. Production setup still needs
an authorized service with independently retrieved metadata, access to the
approved non-exportable signing key, private object write access, and a scoped
write grant to the two publisher tables. Stage and prove each device's plan
before adding its readiness row; do not fabricate readiness when the installed
updater cannot accept the package. Configure and test this service on a trusted
host, not as arbitrary GitHub Actions code on the key-holder workstation.
