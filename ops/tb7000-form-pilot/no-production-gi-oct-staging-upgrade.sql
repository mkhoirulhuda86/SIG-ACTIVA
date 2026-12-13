-- Isolated October 2026 staging role only; this intentionally does not broaden the installed period scope.
CREATE OR REPLACE FUNCTION public.tb7000_resume_form(
  job uuid, device varchar, actor integer, capture_sha text, inputs jsonb
) RETURNS boolean LANGUAGE sql SET search_path = '' AS $$
  WITH resumed AS (
    UPDATE public.cost_tb_agent_jobs
    SET status='QUEUED',summary=summary||
        pg_catalog.jsonb_build_object('formResume',inputs)
    WHERE id=job AND "deviceId"=device AND "requestedById"=actor AND status='WAITING_FORM'
      AND "companyCode"='7000' AND "fiscalYear"=2026 AND "fiscalPeriod"=10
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

REVOKE ALL ON FUNCTION public.tb7000_resume_form(uuid,varchar,integer,text,jsonb) FROM PUBLIC, anon, authenticated;
