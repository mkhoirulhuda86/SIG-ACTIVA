-- Queue pilot only. No trigger, browser access, or activation on deploy.
CREATE TABLE public.cost_tb_document_evidence_jobs (
  id uuid PRIMARY KEY,
  device_id varchar(36) NOT NULL REFERENCES public.desktop_agent_devices(id) ON DELETE RESTRICT,
  period_id integer NOT NULL REFERENCES public.cost_periods(id) ON DELETE RESTRICT,
  current_run_id integer NOT NULL REFERENCES public.cost_calculation_runs(id) ON DELETE RESTRICT,
  previous_run_id integer NOT NULL REFERENCES public.cost_calculation_runs(id) ON DELETE RESTRICT,
  lineage_key char(64) NOT NULL UNIQUE CHECK (lineage_key ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('QUEUED','RUNNING','COMPLETED','PARTIAL','SKIPPED','FAILED','SUPERSEDED')),
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan)='object'),
  result jsonb CHECK (result IS NULL OR jsonb_typeof(result)='array'),
  lease_hash char(64),
  result_hash char(64),
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK (current_run_id <> previous_run_id),
  CHECK (status <> 'RUNNING' OR (lease_hash IS NOT NULL AND lease_until IS NOT NULL))
);

CREATE INDEX cost_tb_document_evidence_pending ON public.cost_tb_document_evidence_jobs (device_id, created_at) WHERE status='QUEUED';
CREATE UNIQUE INDEX cost_tb_document_evidence_one_running ON public.cost_tb_document_evidence_jobs (device_id) WHERE status='RUNNING';
CREATE INDEX cost_tb_document_evidence_period ON public.cost_tb_document_evidence_jobs (period_id,current_run_id,previous_run_id);
ALTER TABLE public.cost_tb_document_evidence_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cost_tb_document_evidence_jobs FROM PUBLIC, anon, authenticated;
