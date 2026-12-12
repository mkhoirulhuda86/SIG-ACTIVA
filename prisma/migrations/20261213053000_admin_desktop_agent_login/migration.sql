-- Private, explicit admin instructions. No passwords or connection parameters.
CREATE TABLE IF NOT EXISTS public.desktop_agent_sap_login (
  id varchar(36) PRIMARY KEY,
  device_id varchar(36) NOT NULL REFERENCES public.desktop_agent_devices(id),
  requested_by integer NOT NULL REFERENCES public.users(id),
  state varchar(12) NOT NULL DEFAULT 'QUEUED',
  outcome varchar(32),
  claim_hash varchar(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK (state IN ('QUEUED','RUNNING','DONE','EXPIRED')),
  CHECK ((state='RUNNING') = (claim_hash IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS desktop_agent_sap_login_single_active ON public.desktop_agent_sap_login(device_id)
  WHERE state IN ('QUEUED','RUNNING');
CREATE INDEX IF NOT EXISTS desktop_agent_sap_login_history ON public.desktop_agent_sap_login(device_id, created_at DESC);
ALTER TABLE public.desktop_agent_sap_login ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.desktop_agent_sap_login FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.desktop_agent_sap_login_presence (
  device_id varchar(36) PRIMARY KEY REFERENCES public.desktop_agent_devices(id),
  capable boolean NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.desktop_agent_sap_login_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.desktop_agent_sap_login_presence FROM PUBLIC, anon, authenticated;
