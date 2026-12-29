# F01/F02/F03 controlled rollout

- F01: one random signed session ID per login, persisted in auth_sessions (no raw
  cookie stored). Database-bound expiry and identity/approval/role on every
  protected request; revoke on logout or admin command. A database trigger revokes
  all grants upon credential, approval, role or verified-email changes; user
  deletion cascades. Invalid or unavailable grants fail closed. Expired grants
  for the user are removed upon a later login; schedule a reviewed retention cleanup
  if monitoring shows accumulation. No production data backfill is required.
- F02: account check is admin-only; after checking the password, login may include
  the account's own approval and email status. Browser preserves its feedback
  without public probing. Registration returns generic responses for duplicates;
  unknown-account login performs a dummy password check. Timing equality is not
  guaranteed over network and should be verified in an isolated test.
- F03: per-response script nonce passed in the request CSP for Next rendering; dynamic
  documents, no shared CDN cache. Script inline/eval disabled in production;
  self-hosted scripts and workers allowed; inline styles retained for GSAP and
  library compatibility. Existing HTTPS/WSS connect policy retained until explicit
  service-specific testing. No claim of complete XSS immunity.

## Release order (owner approval before production)

1. Validate security tests, migration against disposable DB, typecheck, build,
   preview login and browser interactions. Confirm account schema and effective
   runtime DB role by read-only inspection of the approved production target.
2. Apply only the additive SQL in supabase/migrations/20261223140000_auth_session_revocation.sql
   through controlled Supabase migration tooling. Verify table, RLS, grants, trigger
   and indexes. Never use prisma migrate deploy/reset/db push on production.
3. Merge exact tested PR through protected main. New code rejects legacy cookies
   intentionally; all users login once again after rollout. Notify users before rollout.
4. Confirm production alias and read-only smoke; authenticated tests only with
   approved test accounts and no SAP posting. Monitor login failures and latency.
5. Rollback: prefer a forward fix; if necessary owner-approved redeploy of prior
   application is possible but reopens legacy stateless-session risk. Do not drop
   the auth session table, disable RLS, weaken CSP or change secrets as a shortcut.
   Never claim completion before production migration and validation.

Optional UI fixture scripts require SIG_FIXTURE_SESSION_TOKEN issued by the disposable
local app; never supply production cookies. The mandatory balance CI provisions
actual session grants in its isolated database.
