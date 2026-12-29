-- Restrict access to the server-side Prisma data path.
-- Role guards keep this migration portable to standalone PostgreSQL.
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.fluktuasi_reason_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.fluktuasi_reason_overrides FROM PUBLIC;
REVOKE ALL PRIVILEGES ON SEQUENCE public.fluktuasi_reason_overrides_id_seq FROM PUBLIC;
DO $guard$
DECLARE
  client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.fluktuasi_reason_overrides FROM %I', client_role);
      EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE public.fluktuasi_reason_overrides_id_seq FROM %I', client_role);
      IF has_table_privilege(client_role, 'public.fluktuasi_reason_overrides', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_sequence_privilege(client_role, 'public.fluktuasi_reason_overrides_id_seq', 'USAGE,SELECT,UPDATE') THEN
        RAISE EXCEPTION 'Unexpected privileges remain for %', client_role;
      END IF;
    END IF;
  END LOOP;
END $guard$;
