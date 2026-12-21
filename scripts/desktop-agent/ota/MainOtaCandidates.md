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
