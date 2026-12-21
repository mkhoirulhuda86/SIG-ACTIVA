BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
DO $guard$
DECLARE
  tables_found integer;
BEGIN
  SELECT count(*) INTO tables_found
  FROM pg_constraint AS c JOIN pg_class AS t ON t.oid=c.conrelid
  WHERE c.connamespace='desktop_ota'::regnamespace
    AND c.conname='ota_preparation_only_no_rows'
    AND c.contype='c' AND pg_get_constraintdef(c.oid)='CHECK (false)'
    AND t.relrowsecurity AND t.relname IN ('release','presence','target','event');
  IF tables_found<>4 THEN
    RAISE EXCEPTION 'Unexpected OTA preparation schema; inspect before enabling writes';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema='desktop_ota' AND grantee IN ('PUBLIC','anon','authenticated')
  ) THEN
    RAISE EXCEPTION 'Unexpected client grants on private OTA schema';
  END IF;
END
$guard$;
ALTER TABLE desktop_ota.presence ADD CONSTRAINT production_presence_device_id_fkey
  FOREIGN KEY (device_id) REFERENCES public.desktop_agent_devices(id) ON DELETE RESTRICT;
ALTER TABLE desktop_ota.target ADD CONSTRAINT production_target_device_id_fkey
  FOREIGN KEY (device_id) REFERENCES public.desktop_agent_devices(id) ON DELETE RESTRICT;
ALTER TABLE desktop_ota.release DROP CONSTRAINT ota_preparation_only_no_rows;
ALTER TABLE desktop_ota.presence DROP CONSTRAINT ota_preparation_only_no_rows;
ALTER TABLE desktop_ota.target DROP CONSTRAINT ota_preparation_only_no_rows;
ALTER TABLE desktop_ota.event DROP CONSTRAINT ota_preparation_only_no_rows;
COMMIT;
