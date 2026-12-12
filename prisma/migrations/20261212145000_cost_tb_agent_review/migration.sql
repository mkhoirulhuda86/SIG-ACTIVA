-- Additive: only new TB agent review storage; preserve all existing financial data.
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
  "compactPlan" jsonb,
  "compactPacket" text,
  CHECK ((status = 'RUNNING') = ("leaseUntil" IS NOT NULL)),
  CHECK (status <> 'REVIEW' OR ("resultHash" IS NOT NULL AND (
    ("compactPlan" IS NULL AND "objectKey" IS NOT NULL AND "compactPacket" IS NULL)
    OR ("compactPlan" IS NOT NULL AND "objectKey" IS NULL AND "compactPacket" IS NOT NULL)
  )))
);
CREATE UNIQUE INDEX IF NOT EXISTS cost_tb_agent_one_running
  ON public.cost_tb_agent_jobs ("deviceId") WHERE status = 'RUNNING';
CREATE UNIQUE INDEX IF NOT EXISTS cost_tb_agent_no_duplicate_pending_period
  ON public.cost_tb_agent_jobs ("deviceId","companyCode","fiscalYear","fiscalPeriod") WHERE status IN ('QUEUED','RUNNING');
CREATE INDEX IF NOT EXISTS cost_tb_agent_history ON public.cost_tb_agent_jobs ("deviceId","createdAt" DESC);
ALTER TABLE public.cost_tb_agent_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cost_tb_agent_jobs FROM PUBLIC, anon, authenticated;

-- Dedicated private bucket. No client-facing object policies are introduced.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('cost-tb-workbooks-production','cost-tb-workbooks-production',false,26214400,
  ARRAY['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
ON CONFLICT (id) DO NOTHING;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets
    WHERE id = 'cost-tb-workbooks-production' AND public) THEN
    RAISE EXCEPTION 'TB production archive bucket must be private';
  END IF;
END $$;

-- Existing entries retain their historical calculation behavior.
ALTER TABLE public.cost_adjustments
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS "impactKind" text NOT NULL DEFAULT 'NATURE',
  ADD COLUMN IF NOT EXISTS "reviewedById" integer REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN IF NOT EXISTS "reviewedAt" timestamp(3);
CREATE INDEX IF NOT EXISTS cost_adjustments_period_status_idx ON public.cost_adjustments ("periodId", status);
