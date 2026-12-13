-- Staging only. Requires the existing WAITING_FORM constraint and queue index.
BEGIN;
CREATE FUNCTION public.tb2000_hold_for_form(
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
      AND "companyCode"='2000' AND "fiscalPeriod" BETWEEN 2 AND 12
      AND "compactPlan"->'scope'=pg_catalog.jsonb_build_object(
        'companyCode',"companyCode",'fiscalYear',"fiscalYear",'fiscalPeriod',"fiscalPeriod")
      AND "compactPlan"->'needsForm'='true'::jsonb AND NOT ("compactPlan" ? 'workbookRevision')
      AND NOT COALESCE(summary ? 'formCapture',false)
      AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=device AND d."revokedAt" IS NULL)
    RETURNING 1
  )
  SELECT EXISTS(SELECT 1 FROM held);
$$;

CREATE FUNCTION public.tb2000_resume_form(
  job uuid, device varchar, actor integer, capture_sha text, inputs jsonb
) RETURNS boolean LANGUAGE sql SET search_path = '' AS $$
  WITH resumed AS (
    UPDATE public.cost_tb_agent_jobs
    SET status='QUEUED',summary=summary||
        pg_catalog.jsonb_build_object('formResume',inputs)
    WHERE id=job AND "deviceId"=device AND "requestedById"=actor AND status='WAITING_FORM'
      AND "companyCode"='2000' AND "fiscalPeriod" BETWEEN 2 AND 12
      AND "compactPlan"->'scope'=pg_catalog.jsonb_build_object(
        'companyCode',"companyCode",'fiscalYear',"fiscalYear",'fiscalPeriod',"fiscalPeriod")
      AND summary#>>'{formCapture,sourceSha256}'=capture_sha
      AND capture_sha ~ '^[a-f0-9]{64}$' AND inputs->>'sourceSha256'=capture_sha
      AND inputs->>'jobId'=job::text AND inputs->>'protocol'='1'
      AND inputs->'scope'="compactPlan"->'scope'
      AND NOT (inputs ?| ARRAY['prices','giCorrection','dmoInactivity'])
      AND inputs->>'baselineAdjustmentSha256' ~ '^[a-f0-9]{64}$'
      AND pg_catalog.jsonb_typeof(inputs->'adjustments')='array'
      AND pg_catalog.pg_column_size(inputs)<=65536
      AND inputs->>'inputsSha256' ~ '^[a-f0-9]{64}$'
      AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=device AND d."revokedAt" IS NULL)
    RETURNING 1
  )
  SELECT EXISTS(SELECT 1 FROM resumed);
$$;

-- Default EXECUTE granted by Postgres must not create a browser-accessible RPC.
REVOKE ALL ON FUNCTION public.tb2000_hold_for_form(uuid,varchar,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tb2000_resume_form(uuid,varchar,integer,text,jsonb) FROM PUBLIC, anon, authenticated;

COMMIT;
