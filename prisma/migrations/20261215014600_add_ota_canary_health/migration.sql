-- Staging only. Never run this migration in SIG Activa Production.
CREATE TABLE desktop_ota.canary_health (
 device_id varchar(36) PRIMARY KEY REFERENCES public.desktop_agent_devices(id) ON DELETE CASCADE,
 checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE desktop_ota.canary_health ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON desktop_ota.canary_health FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION desktop_ota.guard_sap_admission() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog' AS $$
DECLARE new_row jsonb := to_jsonb(NEW); old_row jsonb; target_device text; job_state text;
BEGIN
  old_row := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  job_state := coalesce(new_row->>'status',new_row->>'state');
  IF job_state NOT IN ('QUEUED','RUNNING','POSTING') OR job_state IS NOT DISTINCT FROM coalesce(old_row->>'status',old_row->>'state') THEN RETURN NEW; END IF;
  target_device := coalesce(new_row->>'deviceId',new_row->>'device_id');
  PERFORM 1 FROM public.desktop_agent_devices WHERE id=target_device FOR UPDATE;
  IF EXISTS (SELECT 1 FROM desktop_ota.canary_health WHERE device_id=target_device) THEN
    RAISE EXCEPTION 'Isolated desktop agent cannot take a business job' USING ERRCODE='55000';
  END IF;
  IF job_state='QUEUED' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM desktop_ota.target WHERE device_id=target_device AND state IN ('INSTALLING','UNKNOWN')) THEN
    RAISE EXCEPTION 'Desktop Agent update in progress or unverified' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION desktop_ota.guard_sap_admission() FROM PUBLIC, anon, authenticated;
