-- Candidate migration, additive. Keep feature flag off until installer + enrollment are wired.
-- Requires ota-pilot-foundation.sql; adds enrollment and work admission protection.
SET LOCAL lock_timeout = '2s';
CREATE TABLE desktop_ota.paired_device_proof (
 device_id varchar(36) PRIMARY KEY REFERENCES public.desktop_agent_devices(id) ON DELETE RESTRICT,
 key_sha text NOT NULL UNIQUE CHECK(key_sha ~ '^[a-f0-9]{64}$'),
 public_key_der bytea NOT NULL CHECK(octet_length(public_key_der) BETWEEN 70 AND 154),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE desktop_ota.paired_device_proof ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE desktop_ota.paired_device_proof FROM PUBLIC, anon, authenticated;
CREATE TABLE desktop_ota.paired_enrollment_challenge (
 device_id varchar(36) PRIMARY KEY REFERENCES public.desktop_agent_devices(id) ON DELETE RESTRICT,
 release_id uuid NOT NULL,
 seq integer NOT NULL CHECK(seq>0),
 package_sha text NOT NULL CHECK(package_sha ~ '^[a-f0-9]{64}$'),
 boot_id uuid NOT NULL,
 key_sha text NOT NULL CHECK(key_sha ~ '^[a-f0-9]{64}$'),
 nonce_sha text NOT NULL UNIQUE CHECK(nonce_sha ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
ALTER TABLE desktop_ota.paired_enrollment_challenge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE desktop_ota.paired_enrollment_challenge FROM PUBLIC, anon, authenticated;

-- Enable only after the common OTA barrier functions, persistence tables, and
-- enrolled-device proof path are deployed. Ordinary legacy paired devices are
-- not restricted by OTA until their own barrier row exists.
CREATE OR REPLACE FUNCTION desktop_ota.production_work_admission_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d text; s text; lock_phase text;
BEGIN
 IF TG_TABLE_NAME='desktop_agent_sap_login' THEN
  d := NEW.device_id; s := NEW.state;
 ELSE
  d := NEW."deviceId"; s := NEW.status;
 END IF;
 -- Keep queued work and result reconciliation available during maintenance;
 -- only entry to active work is denied. Lock ordering matches arm/agent claims.
 IF d IS NULL OR s IS NULL OR s NOT IN ('RUNNING','POSTING') THEN RETURN NEW; END IF;
 PERFORM 1 FROM public.desktop_agent_devices WHERE id=d FOR UPDATE;
 SELECT b.phase INTO lock_phase FROM desktop_ota.production_device_barrier b WHERE b.device_id=d FOR UPDATE;
 IF lock_phase IN ('ARMED','UNKNOWN') THEN RAISE EXCEPTION 'Agent sedang dalam pemeliharaan OTA' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION desktop_ota.production_work_admission_guard() FROM PUBLIC,anon,authenticated;


CREATE TRIGGER ota_hpp_admission
 BEFORE INSERT OR UPDATE OF "deviceId",status ON public.hpp_sync_jobs
 FOR EACH ROW EXECUTE FUNCTION desktop_ota.production_work_admission_guard();
CREATE TRIGGER ota_tb_admission
 BEFORE INSERT OR UPDATE OF "deviceId",status ON public.cost_tb_agent_jobs
 FOR EACH ROW EXECUTE FUNCTION desktop_ota.production_work_admission_guard();
CREATE TRIGGER ota_settlement_admission
 BEFORE INSERT OR UPDATE OF "deviceId",status ON public."SettlementActualJob"
 FOR EACH ROW EXECUTE FUNCTION desktop_ota.production_work_admission_guard();
CREATE TRIGGER ota_sap_login_admission
 BEFORE INSERT OR UPDATE OF device_id,state ON public.desktop_agent_sap_login
 FOR EACH ROW EXECUTE FUNCTION desktop_ota.production_work_admission_guard();
