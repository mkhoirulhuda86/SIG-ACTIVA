-- STAGING ONLY. Do not apply this migration to production.
CREATE TABLE IF NOT EXISTS oi_exp_agent_pilot_jobs (
  id varchar(36) PRIMARY KEY,
  "requestedById" integer NOT NULL,
  "deviceId" varchar(36) NOT NULL REFERENCES desktop_agent_devices(id) ON DELETE RESTRICT,
  status varchar(24) NOT NULL CHECK (status IN ('QUEUED','RUNNING','PREVIEW','FAILED','CANCELLED')),
  scope jsonb NOT NULL,
  "errorCode" varchar(40),
  preview jsonb,
  "leaseHash" varchar(64),
  "leaseUntil" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT current_timestamp,
  "completedAt" timestamptz
);
CREATE INDEX IF NOT EXISTS oi_exp_agent_pilot_device_status_idx
  ON oi_exp_agent_pilot_jobs("deviceId",status,"createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS oi_exp_agent_pilot_one_inflight
  ON oi_exp_agent_pilot_jobs("deviceId") WHERE status IN ('QUEUED','RUNNING');
ALTER TABLE oi_exp_agent_pilot_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON oi_exp_agent_pilot_jobs FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS oi_exp_agent_pilot_accounts (
  "accountCode" text PRIMARY KEY CHECK ("accountCode" ~ '^[0-9]{6,12}$')
);
ALTER TABLE oi_exp_agent_pilot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON oi_exp_agent_pilot_accounts FROM anon, authenticated;
INSERT INTO oi_exp_agent_pilot_accounts ("accountCode") VALUES ('99810001'),('99810002'),('99810003')
ON CONFLICT DO NOTHING;


GRANT SELECT ON oi_exp_agent_pilot_accounts TO sig_hpp_preview_runtime;
GRANT SELECT, INSERT, UPDATE ON oi_exp_agent_pilot_jobs TO sig_hpp_preview_runtime;
CREATE POLICY oi_exp_fixture_read ON oi_exp_agent_pilot_accounts FOR SELECT TO sig_hpp_preview_runtime USING (true);
CREATE POLICY oi_exp_job_read ON oi_exp_agent_pilot_jobs FOR SELECT TO sig_hpp_preview_runtime USING (true);
CREATE POLICY oi_exp_job_insert ON oi_exp_agent_pilot_jobs FOR INSERT TO sig_hpp_preview_runtime WITH CHECK (true);
CREATE POLICY oi_exp_job_update ON oi_exp_agent_pilot_jobs FOR UPDATE TO sig_hpp_preview_runtime USING (true) WITH CHECK (true);
