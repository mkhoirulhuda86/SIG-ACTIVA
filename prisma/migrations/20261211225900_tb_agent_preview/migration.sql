-- Preview pilot only. No financial table, upload or period is modified.
CREATE TABLE IF NOT EXISTS public.cost_tb_agent_jobs (
  id uuid PRIMARY KEY,
  "deviceId" varchar(36) NOT NULL REFERENCES public.desktop_agent_devices(id),
  "requestedById" integer NOT NULL REFERENCES public.users(id),
  "companyCode" text NOT NULL CHECK ("companyCode" IN ('2000','7000')),
  "fiscalYear" integer NOT NULL CHECK ("fiscalYear" BETWEEN 2000 AND 2100),
  "fiscalPeriod" integer NOT NULL CHECK ("fiscalPeriod" BETWEEN 1 AND 12),
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','REVIEW','FAILED')),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "leaseHash" varchar(64),
  "leaseUntil" timestamptz,
  "resultHash" varchar(64),
  "completedAt" timestamptz,
  "objectKey" text,
  summary jsonb,
  CHECK ((status = 'RUNNING') = ("leaseUntil" IS NOT NULL)),
  CHECK (status <> 'REVIEW' OR ("resultHash" IS NOT NULL AND "objectKey" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS cost_tb_agent_one_running
  ON public.cost_tb_agent_jobs ("deviceId") WHERE status = 'RUNNING';
CREATE UNIQUE INDEX IF NOT EXISTS cost_tb_agent_no_duplicate_pending_period
  ON public.cost_tb_agent_jobs ("deviceId","companyCode","fiscalYear","fiscalPeriod") WHERE status IN ('QUEUED','RUNNING');
CREATE INDEX IF NOT EXISTS cost_tb_agent_history ON public.cost_tb_agent_jobs ("deviceId","createdAt" DESC);
ALTER TABLE public.cost_tb_agent_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cost_tb_agent_jobs FROM PUBLIC, anon, authenticated;
