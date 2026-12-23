-- Additive authentication-only migration. Existing cookies deliberately require re-login.
CREATE TABLE public.auth_sessions (
  id uuid PRIMARY KEY,
  "userId" integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" timestamptz(3) NOT NULL
);
CREATE INDEX "auth_sessions_userId_expiresAt_idx" ON public.auth_sessions ("userId","expiresAt");
CREATE INDEX "auth_sessions_expiresAt_idx" ON public.auth_sessions ("expiresAt");
ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.auth_sessions FROM PUBLIC, anon, authenticated, service_role;

-- Run in the same transaction as a credential/authorization change. No public execution.
CREATE FUNCTION public.revoke_auth_sessions_on_identity_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.password IS DISTINCT FROM NEW.password OR
     OLD.role IS DISTINCT FROM NEW.role OR
     OLD."isApproved" IS DISTINCT FROM NEW."isApproved" OR
     OLD."emailVerified" IS DISTINCT FROM NEW."emailVerified" OR
     OLD.email IS DISTINCT FROM NEW.email THEN
    DELETE FROM public.auth_sessions WHERE "userId" = NEW.id;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.revoke_auth_sessions_on_identity_change() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER revoke_auth_sessions_on_identity_change
AFTER UPDATE OF password, role, "isApproved", "emailVerified", email ON public.users
FOR EACH ROW EXECUTE FUNCTION public.revoke_auth_sessions_on_identity_change();
