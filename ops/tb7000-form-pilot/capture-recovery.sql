-- Private staging candidate. No grants; a future authenticated server/worker
-- must pin the original checkpoint and explicitly authorize its use.
CREATE FUNCTION public.tb7000_request_capture_recovery(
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
      AND j."companyCode"='7000' AND j.status='FAILED' AND j."completedAt"=p_completed
      AND j."completedAt">statement_timestamp()-interval '2 hours'
      AND j.summary->>'reason'='SCRIPT_FAILED'
      AND NOT(j.summary ?| ARRAY['captureRecovery','formCapture','formResume','workbook','archiveDigest'])
      AND j."compactPlan"->'needsForm'='true'::jsonb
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
