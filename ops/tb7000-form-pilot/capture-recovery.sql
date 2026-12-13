-- Install manually in isolated staging only. The scoped role must already
-- hold its existing table permissions/RLS policies; do not grant more here.
BEGIN;
CREATE OR REPLACE FUNCTION public.tb7000_request_capture_recovery(
  p_job uuid, p_device varchar, p_actor integer, p_completed timestamptz, p_checkpoint_sha text
) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH requested AS (
    UPDATE public.cost_tb_agent_jobs j
    SET status='QUEUED',"completedAt"=NULL,"leaseHash"=NULL,"leaseUntil"=NULL,
        summary=j.summary||pg_catalog.jsonb_build_object(
          'captureRecovery',pg_catalog.jsonb_build_object(
          'checkpointSha256',p_checkpoint_sha,'previousCompletedAt',p_completed,
          'requestedAt',statement_timestamp()))
    WHERE j.id=p_job AND j."deviceId"=p_device AND j."requestedById"=p_actor
      AND j."companyCode"='7000' AND j."fiscalYear"=2026 AND j."fiscalPeriod"=10
      AND j.status='FAILED' AND j."completedAt"=p_completed
      AND j."completedAt">statement_timestamp()-interval '2 hours'
      AND j.summary->>'reason'='SCRIPT_FAILED'
      AND NOT(j.summary ?| ARRAY['captureRecovery','formCapture','formResume','workbook','archiveDigest'])
      AND j."compactPlan"->'needsForm'='true'::jsonb
      AND j."compactPlan"->'scope' = '{"companyCode":"7000","fiscalYear":2026,"fiscalPeriod":10}'::jsonb
      AND NOT(j."compactPlan" ?| ARRAY['simulationMode','workbookRevision','formResume'])
      AND j."leaseUntil" IS NULL AND j."objectKey" IS NULL
      AND j."resultHash" IS NULL AND j."compactPacket" IS NULL
      AND p_checkpoint_sha ~ '^[a-f0-9]{64}$'
      AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d
        WHERE d.id=p_device AND d."revokedAt" IS NULL)
      AND NOT EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs pending
        WHERE pending.id<>j.id AND pending."deviceId"=j."deviceId"
          AND pending."companyCode"=j."companyCode" AND pending."fiscalYear"=j."fiscalYear"
          AND pending."fiscalPeriod"=j."fiscalPeriod"
          AND pending.status IN ('QUEUED','RUNNING','WAITING_FORM'))
    RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM requested);
$$;
REVOKE ALL ON FUNCTION public.tb7000_request_capture_recovery(uuid,varchar,integer,timestamptz,text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.tb7000_request_capture_recovery(uuid,varchar,integer,timestamptz,text)
  TO sigactiva_tb_preview;
COMMIT;
