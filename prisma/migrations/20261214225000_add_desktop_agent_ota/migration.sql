-- Candidate only. Apply in physically separate staging first. No default grants, seeded releases or dispatch.
CREATE SCHEMA IF NOT EXISTS desktop_ota;
REVOKE ALL ON SCHEMA desktop_ota FROM PUBLIC, anon, authenticated;
CREATE TABLE desktop_ota.release (
 id uuid PRIMARY KEY, channel text NOT NULL CHECK(channel='staging'),
 seq integer NOT NULL CHECK(seq>0), version text NOT NULL,
 manifest bytea NOT NULL CHECK(octet_length(manifest) BETWEEN 1 AND 262144),
 signature bytea NOT NULL CHECK(octet_length(signature) BETWEEN 256 AND 1024),
 signer text NOT NULL, manifest_sha text NOT NULL CHECK(manifest_sha ~ '^[a-f0-9]{64}$'),
 package_sha text NOT NULL CHECK(package_sha ~ '^[a-f0-9]{64}$'),
 package_bytes integer NOT NULL CHECK(package_bytes BETWEEN 1 AND 120000000),
 not_before timestamptz NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz,
 approved_by integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(not_before<expires_at), UNIQUE(channel,seq)
);
CREATE TABLE desktop_ota.presence (
 device_id varchar(36) PRIMARY KEY REFERENCES public.desktop_agent_devices(id),
 seq integer NOT NULL CHECK(seq>0), highest_seq integer NOT NULL CHECK(highest_seq>=seq),
 version text NOT NULL, package_sha text NOT NULL CHECK(package_sha ~ '^[a-f0-9]{64}$'),
 start_id uuid NOT NULL, checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE desktop_ota.target (
 id uuid PRIMARY KEY, release_id uuid NOT NULL REFERENCES desktop_ota.release(id), device_id varchar(36) NOT NULL REFERENCES public.desktop_agent_devices(id),
 requested_by integer NOT NULL, state text NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','CLAIMED','INSTALLING','UNKNOWN','SUCCEEDED','ROLLED_BACK','CANCELLED')),
 attempt integer NOT NULL DEFAULT 0, claim_hash text CHECK(claim_hash ~ '^[a-f0-9]{64}$'), restart_hash text CHECK(restart_hash ~ '^[a-f0-9]{64}$'),
 lease_until timestamptz, old_seq integer, old_version text, old_sha text, old_start uuid, new_start uuid,
 created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 CHECK(state NOT IN ('INSTALLING','UNKNOWN') OR (restart_hash IS NOT NULL AND old_seq IS NOT NULL AND old_version IS NOT NULL AND old_sha IS NOT NULL AND old_start IS NOT NULL)),
 UNIQUE(device_id,release_id)
);
CREATE UNIQUE INDEX ota_one_open_per_device ON desktop_ota.target(device_id) WHERE state IN ('QUEUED','CLAIMED','INSTALLING','UNKNOWN');
CREATE INDEX ota_history ON desktop_ota.target(device_id,created_at DESC);
CREATE TABLE desktop_ota.event (
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, target_id uuid NOT NULL REFERENCES desktop_ota.target(id),
 attempt integer NOT NULL, state text NOT NULL, event_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(target_id,attempt,state)
);
ALTER TABLE desktop_ota.release ENABLE ROW LEVEL SECURITY;
ALTER TABLE desktop_ota.presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE desktop_ota.target ENABLE ROW LEVEL SECURITY;
ALTER TABLE desktop_ota.event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA desktop_ota FROM PUBLIC, anon, authenticated;
-- Shared serialization even for older job routes. HPP/TB and Settlement already lock the same paired
-- device row in their common claim lanes. A private trigger also covers any direct admitted path.
CREATE FUNCTION desktop_ota.guard_sap_admission() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog' AS $$
DECLARE new_row jsonb := to_jsonb(NEW); old_row jsonb; target_device text; job_state text;
BEGIN
  old_row := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  job_state := coalesce(new_row->>'status',new_row->>'state');
  IF job_state NOT IN ('RUNNING','POSTING') OR job_state IS NOT DISTINCT FROM coalesce(old_row->>'status',old_row->>'state') THEN RETURN NEW; END IF;
  target_device := coalesce(new_row->>'deviceId',new_row->>'device_id');
  PERFORM 1 FROM public.desktop_agent_devices WHERE id=target_device FOR UPDATE;
  IF EXISTS (SELECT 1 FROM desktop_ota.target WHERE device_id=target_device AND state IN ('INSTALLING','UNKNOWN')) THEN
    RAISE EXCEPTION 'Desktop Agent update in progress or unverified' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION desktop_ota.guard_sap_admission() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ota_gate_hpp BEFORE INSERT OR UPDATE OF status ON public.hpp_sync_jobs FOR EACH ROW EXECUTE FUNCTION desktop_ota.guard_sap_admission();
CREATE TRIGGER ota_gate_tb BEFORE INSERT OR UPDATE OF status ON public.cost_tb_agent_jobs FOR EACH ROW EXECUTE FUNCTION desktop_ota.guard_sap_admission();
CREATE TRIGGER ota_gate_settlement BEFORE INSERT OR UPDATE OF status ON public."SettlementActualJob" FOR EACH ROW EXECUTE FUNCTION desktop_ota.guard_sap_admission();
CREATE TRIGGER ota_gate_sap_login BEFORE INSERT OR UPDATE OF state ON public.desktop_agent_sap_login FOR EACH ROW EXECUTE FUNCTION desktop_ota.guard_sap_admission();
CREATE TRIGGER ota_gate_settlement_pilot BEFORE INSERT OR UPDATE OF status ON public."SettlementPilotJob" FOR EACH ROW EXECUTE FUNCTION desktop_ota.guard_sap_admission();

CREATE FUNCTION desktop_ota.guard_release_changes() RETURNS trigger LANGUAGE plpgsql SET search_path='pg_catalog' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'OTA release history is immutable' USING ERRCODE='55000';
  END IF;
  IF (to_jsonb(NEW)-'revoked_at') IS DISTINCT FROM (to_jsonb(OLD)-'revoked_at') OR
     (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'OTA release metadata is immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION desktop_ota.guard_release_changes() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ota_release_immutable BEFORE UPDATE OR DELETE ON desktop_ota.release
FOR EACH ROW EXECUTE FUNCTION desktop_ota.guard_release_changes();
