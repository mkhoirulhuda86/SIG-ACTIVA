-- Additive pilot prerequisite on the existing desktop_ota schema.
-- Apply before ota-paired-enrollment-migration.sql, via the reviewed Supabase ledger.
-- Creates no barrier rows or release targets; existing devices are not armed.
SET LOCAL lock_timeout = '2s';

CREATE TABLE desktop_ota.production_device_barrier (
 device_id varchar(36) PRIMARY KEY REFERENCES public.desktop_agent_devices(id) ON DELETE RESTRICT,
 phase text NOT NULL DEFAULT 'IDLE' CHECK (phase IN ('IDLE','ARMED','UNKNOWN')),
 generation uuid,
 target_id uuid UNIQUE REFERENCES desktop_ota.target(id) ON DELETE RESTRICT,
 baseline_start_id uuid,
 baseline_package_sha text CHECK (baseline_package_sha ~ '^[a-f0-9]{64}$'),
 armed_at timestamptz,
 CONSTRAINT prod_barrier_tuple CHECK (
   (phase='IDLE' AND generation IS NULL AND target_id IS NULL AND baseline_start_id IS NULL AND baseline_package_sha IS NULL AND armed_at IS NULL)
   OR (phase IN ('ARMED','UNKNOWN') AND generation IS NOT NULL AND target_id IS NOT NULL AND baseline_start_id IS NOT NULL AND baseline_package_sha IS NOT NULL AND armed_at IS NOT NULL))
);

CREATE TABLE desktop_ota.production_finish_receipt (
 target_id uuid PRIMARY KEY REFERENCES desktop_ota.target(id) ON DELETE RESTRICT,
 device_id varchar(36) NOT NULL REFERENCES public.desktop_agent_devices(id) ON DELETE RESTRICT,
 generation uuid NOT NULL,
 attempt integer NOT NULL CHECK (attempt>0),
 restart_hash text NOT NULL CHECK (restart_hash ~ '^[a-f0-9]{64}$'),
 proof_digest text NOT NULL CHECK (proof_digest ~ '^[a-f0-9]{64}$'),
 outcome text NOT NULL CHECK (outcome IN ('SUCCEEDED','ROLLED_BACK')),
 start_id uuid NOT NULL,
 seq integer NOT NULL CHECK (seq>0),
 package_sha text NOT NULL CHECK (package_sha ~ '^[a-f0-9]{64}$')
);

CREATE TABLE desktop_ota.production_baseline_challenge (
 device_id varchar(36) PRIMARY KEY REFERENCES desktop_ota.production_device_barrier(device_id) ON DELETE CASCADE,
 nonce_hash text NOT NULL UNIQUE CHECK (nonce_hash ~ '^[a-f0-9]{64}$'),
 start_id uuid NOT NULL,
 seq integer NOT NULL CHECK (seq>0),
 package_sha text NOT NULL CHECK (package_sha ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);

ALTER TABLE desktop_ota.production_device_barrier ENABLE ROW LEVEL SECURITY;
ALTER TABLE desktop_ota.production_finish_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE desktop_ota.production_baseline_challenge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON desktop_ota.production_device_barrier,desktop_ota.production_finish_receipt,
 desktop_ota.production_baseline_challenge FROM PUBLIC,anon,authenticated;

CREATE FUNCTION desktop_ota.production_device_busy(p_device text)
RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.hpp_sync_jobs WHERE "deviceId"=p_device AND status IN ('QUEUED','RUNNING'))
 OR EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE "deviceId"=p_device AND status IN ('QUEUED','RUNNING'))
 OR EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=p_device AND status IN ('QUEUED','RUNNING','POSTING','UNVERIFIED'))
 OR EXISTS(SELECT 1 FROM public.desktop_agent_sap_login WHERE device_id=p_device AND state IN ('QUEUED','RUNNING') AND expires_at>now());
$$;

CREATE FUNCTION desktop_ota.issue_production_baseline_challenge(p_device text,p_hash text,p_start uuid,p_seq integer,p_sha text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE affected integer;
BEGIN
 IF p_start='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
 PERFORM 1 FROM public.desktop_agent_devices WHERE id=p_device AND "revokedAt" IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM desktop_ota.production_device_barrier WHERE device_id=p_device AND phase='IDLE' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM desktop_ota.presence WHERE device_id=p_device AND seq=p_seq AND package_sha=p_sha) THEN RETURN false; END IF;
 INSERT INTO desktop_ota.production_baseline_challenge(device_id,nonce_hash,start_id,seq,package_sha,expires_at)
 VALUES(p_device,p_hash,p_start,p_seq,p_sha,clock_timestamp()+interval '30 seconds')
 ON CONFLICT(device_id) DO UPDATE SET nonce_hash=EXCLUDED.nonce_hash,start_id=EXCLUDED.start_id,
 seq=EXCLUDED.seq,package_sha=EXCLUDED.package_sha,expires_at=EXCLUDED.expires_at
 WHERE desktop_ota.production_baseline_challenge.expires_at<=clock_timestamp();
 GET DIAGNOSTICS affected=ROW_COUNT;
 RETURN affected=1;
END $$;

CREATE FUNCTION desktop_ota.consume_production_baseline_challenge(p_device text,p_hash text,p_start uuid,p_seq integer,p_sha text)
RETURNS timestamptz LANGUAGE sql SET search_path=pg_catalog AS $$
 DELETE FROM desktop_ota.production_baseline_challenge AS c
 WHERE c.device_id=p_device AND c.nonce_hash=p_hash AND c.start_id=p_start AND c.seq=p_seq
   AND c.package_sha=p_sha AND c.expires_at>clock_timestamp()
   AND EXISTS(SELECT 1 FROM desktop_ota.production_device_barrier WHERE device_id=p_device AND phase='IDLE')
 RETURNING clock_timestamp();
$$;

CREATE FUNCTION desktop_ota.arm_production_device(p_device text,p_generation uuid,p_start uuid,p_sha text,p_target uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE affected integer;
BEGIN
 PERFORM 1 FROM public.desktop_agent_devices WHERE id=p_device AND "revokedAt" IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM desktop_ota.production_device_barrier WHERE device_id=p_device AND phase='IDLE' FOR UPDATE;
 IF NOT FOUND OR desktop_ota.production_device_busy(p_device) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM desktop_ota.target WHERE id=p_target AND device_id=p_device AND state='CLAIMED' AND lease_until>clock_timestamp())
 OR NOT EXISTS(SELECT 1 FROM desktop_ota.presence WHERE device_id=p_device AND start_id=p_start AND package_sha=p_sha AND checked_at>clock_timestamp()-interval '45 seconds')
 THEN RETURN false; END IF;
 UPDATE desktop_ota.production_device_barrier SET phase='ARMED',generation=p_generation,target_id=p_target,
 baseline_start_id=p_start,baseline_package_sha=p_sha,armed_at=clock_timestamp()
 WHERE device_id=p_device AND phase='IDLE';
 GET DIAGNOSTICS affected=ROW_COUNT;
 RETURN affected=1;
END $$;
REVOKE ALL ON FUNCTION desktop_ota.production_device_busy(text),
 desktop_ota.issue_production_baseline_challenge(text,text,uuid,integer,text),
 desktop_ota.consume_production_baseline_challenge(text,text,uuid,integer,text),
 desktop_ota.arm_production_device(text,uuid,uuid,text,uuid)
 FROM PUBLIC,anon,authenticated;
