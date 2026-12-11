-- Optional only on the explicitly isolated Cost Structure preview.
ALTER TABLE public.cost_tb_agent_jobs
  ADD COLUMN IF NOT EXISTS "compactPlan" jsonb,
  ADD COLUMN IF NOT EXISTS "compactPacket" text;

-- Preserve legacy workbook reviews while requiring a separate immutable
-- compact result for a claimed job with a pinned desktop plan.
ALTER TABLE public.cost_tb_agent_jobs
  DROP CONSTRAINT IF EXISTS cost_tb_agent_jobs_check1,
  ADD CONSTRAINT cost_tb_agent_review_evidence CHECK (
    status <> 'REVIEW'
    OR ("resultHash" IS NOT NULL AND (
      ("compactPlan" IS NULL AND "objectKey" IS NOT NULL AND "compactPacket" IS NULL)
      OR ("compactPlan" IS NOT NULL AND "objectKey" IS NULL AND "compactPacket" IS NOT NULL)
    ))
  );
