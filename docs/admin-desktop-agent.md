# Admin → Desktop Agent

Admin System only. The dashboard reads one shared queue view for HPP, TB and production Settlement, and registers a new device using the existing paired-device registry. The bearer token is shown only on registration and is hashed in the database. Installing Windows Agent and pairing it remain separate.

The Login SAP command is off by default. It requires an exact production database, per-device allowlist and explicitly designated administrator. Apply the additive migration only on the intended database; confirm public/anon/authenticated cannot read either command or presence table. Then configure on Production only:
- SIG_SAP_LOGIN_PRODUCTION=true
- SIG_SAP_LOGIN_DEVICE_ID (paired desktop), SIG_SAP_LOGIN_OPERATOR_ID (approved admin)
- the desktop must enable the explicit local option and have the approved Windows helper, which retrieves the SAP password only from Windows Credential Manager with the local user's authorization.

Each command is attributable, expires in 90 seconds, is leased once, accepts only known outcomes and cannot run concurrently with HPP, TB or Settlement. No browser-entered SAP secrets, arbitrary remote commands, automatic retries, posting, or security-dialog automation. The preview intentionally keeps this live command disabled. Preview monitoring/registration requires SIG_DESKTOP_ADMIN_PREVIEW=true and the exact staging database; without those it is disabled rather than borrowing the production configuration. No extra production secrets or protection changes are needed for displaying the Admin menu.

## Operational alarms and diagnostics
The Admin sidebar no longer lists Security Status. The original authenticated Admin-only route at /security-status remains available for on-demand investigation. It is not a daily security audit. No scheduled probe calls the logout or other mutation endpoints, and no alarm creates a login request or changes the SAP queue.
