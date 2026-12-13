-- Roll out before enabling additional periods; no existing financial rows are changed.
CREATE TABLE IF NOT EXISTS public.cost_tb_agent_period_capability (
  device_id varchar(36) PRIMARY KEY REFERENCES public.desktop_agent_devices(id) ON DELETE CASCADE,
  scopes jsonb NOT NULL CHECK (CASE WHEN jsonb_typeof(scopes)='array' THEN jsonb_array_length(scopes)<=120 ELSE false END),
  checked_at timestamptz NOT NULL
);
ALTER TABLE public.cost_tb_agent_period_capability ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cost_tb_agent_period_capability FROM PUBLIC, anon, authenticated;
