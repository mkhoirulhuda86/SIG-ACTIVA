-- Private staging candidate only. Not a deployable migration until the router
-- and paired desktop worker support form resume. Existing jobs are unchanged.
ALTER TABLE public.cost_tb_agent_jobs
  DROP CONSTRAINT cost_tb_agent_jobs_status_check,
  ADD CONSTRAINT cost_tb_agent_jobs_status_check
     CHECK (status IN ('QUEUED','RUNNING','WAITING_FORM','REVIEW','FAILED'));

-- Waiting for human input reserves the original company/period, not the
-- physical SAP session. No second job can slip in for that scope.
DROP INDEX public.cost_tb_agent_no_duplicate_pending_period;
CREATE UNIQUE INDEX cost_tb_agent_no_duplicate_pending_period
  ON public.cost_tb_agent_jobs ("deviceId","companyCode","fiscalYear","fiscalPeriod")
  WHERE status IN ('QUEUED','RUNNING','WAITING_FORM');

CREATE FUNCTION public.tb7000_hold_for_form(
  job uuid, device varchar, active_lease text, capture_sha text
) RETURNS boolean LANGUAGE sql SET search_path = '' AS $$
  WITH held AS (
    UPDATE public.cost_tb_agent_jobs
    SET status='WAITING_FORM',"leaseUntil"=NULL,"leaseHash"=NULL,
        summary=COALESCE(summary,'{}'::jsonb)||pg_catalog.jsonb_build_object('formCapture',
           pg_catalog.jsonb_build_object('sourceSha256',capture_sha,'capturedAt',
             pg_catalog.floor(EXTRACT(EPOCH FROM statement_timestamp())*1000)::bigint))
    WHERE id=job AND "deviceId"=device AND status='RUNNING'
      AND "leaseUntil">statement_timestamp() AND "leaseHash"=active_lease
      AND active_lease ~ '^[a-f0-9]{64}$' AND capture_sha ~ '^[a-f0-9]{64}$'
      AND "companyCode"='7000' AND "fiscalPeriod" BETWEEN 2 AND 12
      AND "compactPlan"->'scope'=pg_catalog.jsonb_build_object(
        'companyCode',"companyCode",'fiscalYear',"fiscalYear",'fiscalPeriod',"fiscalPeriod")
      AND "compactPlan"->'needsForm'='true'::jsonb AND NOT ("compactPlan" ? 'workbookRevision')
      AND NOT COALESCE(summary ? 'formCapture',false)
      AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=device AND d."revokedAt" IS NULL)
    RETURNING 1
  )
  SELECT EXISTS(SELECT 1 FROM held);
$$;

CREATE FUNCTION public.tb7000_resume_form(
  job uuid, device varchar, actor integer, capture_sha text, inputs jsonb
) RETURNS boolean LANGUAGE sql SET search_path = '' AS $$
  WITH resumed AS (
    UPDATE public.cost_tb_agent_jobs
    SET status='QUEUED',summary=summary||
        pg_catalog.jsonb_build_object('formResume',inputs)
    WHERE id=job AND "deviceId"=device AND "requestedById"=actor AND status='WAITING_FORM'
      AND "companyCode"='7000' AND "fiscalPeriod" BETWEEN 2 AND 12
      AND "compactPlan"->'scope'=pg_catalog.jsonb_build_object(
        'companyCode',"companyCode",'fiscalYear',"fiscalYear",'fiscalPeriod',"fiscalPeriod")
      AND summary#>>'{formCapture,sourceSha256}'=capture_sha
      AND capture_sha ~ '^[a-f0-9]{64}$' AND inputs->>'sourceSha256'=capture_sha
      AND inputs->>'jobId'=job::text AND inputs->>'protocol'='1'
      AND inputs->'scope'="compactPlan"->'scope'
      AND (inputs->'dmoInactivity') IS NOT DISTINCT FROM (summary#>'{formCapture,dmoInactivity}')
      AND (inputs->'dmoNoProductionGi') IS NOT DISTINCT FROM (summary#>'{formCapture,dmoNoProductionGi}')
      AND pg_catalog.jsonb_typeof(inputs->'adjustments')='array'
      AND pg_catalog.pg_column_size(inputs)<=65536
      AND inputs->>'inputsSha256' ~ '^[a-f0-9]{64}$'
      AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=device AND d."revokedAt" IS NULL)
    RETURNING 1
  )
  SELECT EXISTS(SELECT 1 FROM resumed);
$$;

-- Default EXECUTE granted by Postgres must not create a browser-accessible RPC.
REVOKE ALL ON FUNCTION public.tb7000_hold_for_form(uuid,varchar,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tb7000_resume_form(uuid,varchar,integer,text,jsonb) FROM PUBLIC, anon, authenticated;
