-- Manual deployment to verified dedicated Stage only. Does not change October
-- function signatures, tables, indexes, RLS, existing grants, or user records.
BEGIN;
DO $stage$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname='sigactiva_tb_preview' AND NOT rolbypassrls AND NOT rolsuper)
 OR NOT EXISTS (SELECT FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='cost_tb_agent_jobs'
       AND policyname='tb_oct_2026_job_enqueue' AND 'sigactiva_tb_preview'=ANY(roles))
 THEN RAISE EXCEPTION 'Expected isolated Stage checkpoint environment is absent'; END IF;
END
$stage$;

CREATE FUNCTION public.tb7000_scoped_hold_for_form(
 target_job uuid, target_device varchar, lease_sha text, source_sha text,
 fiscal_year integer, fiscal_month integer, date_from text, date_to text
) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
 WITH fiscal AS (
  SELECT CASE WHEN fiscal_year BETWEEN 2000 AND 2100 AND fiscal_month BETWEEN 1 AND 12 THEN pg_catalog.make_date(fiscal_year,fiscal_month,1) END AS first
 ), held AS (
  UPDATE public.cost_tb_agent_jobs j SET status='WAITING_FORM',"leaseUntil"=NULL,"leaseHash"=NULL,
   summary=COALESCE(j.summary,'{}'::jsonb)||pg_catalog.jsonb_build_object('formCapture',
    pg_catalog.jsonb_build_object('sourceSha256',source_sha,'capturedAt',pg_catalog.floor(EXTRACT(EPOCH FROM statement_timestamp())*1000)::bigint,
      'postingFrom',date_from,'postingTo',date_to))
  FROM fiscal f
  WHERE f.first IS NOT NULL AND date_from=pg_catalog.to_char(f.first,'YYYY-MM-DD')
   AND date_to=pg_catalog.to_char(f.first+interval '1 month -1 day','YYYY-MM-DD')
   AND j.id=target_job AND j."deviceId"=target_device AND j.status='RUNNING'
   AND j."leaseUntil">statement_timestamp() AND j."leaseHash"=lease_sha
   AND lease_sha ~ '^[a-f0-9]{64}$' AND source_sha ~ '^[a-f0-9]{64}$'
   AND j."companyCode"='7000' AND j."fiscalYear"=fiscal_year AND j."fiscalPeriod"=fiscal_month
   AND j."compactPlan"->'scope'=pg_catalog.jsonb_build_object('companyCode','7000','fiscalYear',fiscal_year,'fiscalPeriod',fiscal_month)
   AND j."compactPlan"->'needsForm'='true'::jsonb AND j."compactPlan"->'scopedForm'='true'::jsonb
   AND NOT (j."compactPlan" ?| ARRAY['workbookRevision','simulationMode','formResume'])
   AND NOT COALESCE(j.summary ?| ARRAY['formCapture','formResume','captureRecovery','form7000Retry','form7000Materialize'],false)
   AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=target_device AND d."revokedAt" IS NULL)
  RETURNING j.id
 ) SELECT EXISTS(SELECT 1 FROM held);
$$;

CREATE FUNCTION public.tb7000_scoped_resume_form(
 target_job uuid, target_device varchar, actor integer, source_sha text, fiscal_year integer, fiscal_month integer, inputs jsonb
) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
 WITH fiscal AS (
  SELECT CASE WHEN fiscal_year BETWEEN 2000 AND 2100 AND fiscal_month BETWEEN 1 AND 12 THEN pg_catalog.make_date(fiscal_year,fiscal_month,1) END AS first
 ), resumed AS (
  UPDATE public.cost_tb_agent_jobs j SET status='QUEUED',
   summary=j.summary||pg_catalog.jsonb_build_object('formResume',inputs)
  FROM fiscal f
  WHERE f.first IS NOT NULL AND j.id=target_job AND j."deviceId"=target_device AND j."requestedById"=actor AND j.status='WAITING_FORM'
   AND j."leaseHash" IS NULL AND j."leaseUntil" IS NULL
   AND j."companyCode"='7000' AND j."fiscalYear"=fiscal_year AND j."fiscalPeriod"=fiscal_month
   AND j."compactPlan"->'scope'=pg_catalog.jsonb_build_object('companyCode','7000','fiscalYear',fiscal_year,'fiscalPeriod',fiscal_month)
   AND j."compactPlan"->'needsForm'='true'::jsonb AND j."compactPlan"->'scopedForm'='true'::jsonb
   AND NOT (j."compactPlan" ?| ARRAY['workbookRevision','simulationMode','formResume'])
   AND NOT (j.summary ?| ARRAY['formResume','captureRecovery','form7000Retry','form7000Materialize'])
   AND j.summary#>>'{formCapture,sourceSha256}'=source_sha
   AND j.summary#>>'{formCapture,postingFrom}'=pg_catalog.to_char(f.first,'YYYY-MM-DD')
   AND j.summary#>>'{formCapture,postingTo}'=pg_catalog.to_char(f.first+interval '1 month -1 day','YYYY-MM-DD')
   AND source_sha ~ '^[a-f0-9]{64}$' AND inputs->>'sourceSha256'=source_sha
   AND inputs->>'protocol'='1' AND inputs->>'jobId'=target_job::text AND inputs->'scope'=j."compactPlan"->'scope'
   AND inputs->'masterRevision'=j."compactPlan"->'revision' AND inputs->>'inputsSha256' ~ '^[a-f0-9]{64}$'
   AND inputs->>'baselineAdjustmentSha256' ~ '^[a-f0-9]{64}$'
   AND inputs#>>'{giCorrection,rule}' IN ('NO_GI_CORRECTION','LOW_NET_OF_MEDIUM_GI')
   AND pg_catalog.jsonb_typeof(inputs->'adjustments')='array'
   AND CASE WHEN pg_catalog.jsonb_typeof(inputs->'prices')='array' THEN pg_catalog.jsonb_array_length(inputs->'prices')=2 ELSE false END
   AND NOT (inputs ?| ARRAY['provenance','dmoInactivity','dmoNoProductionGi'])
   AND pg_catalog.pg_column_size(inputs)<=65536
   AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=target_device AND d."revokedAt" IS NULL)
  RETURNING j.id
 ) SELECT EXISTS(SELECT 1 FROM resumed);
$$;

REVOKE ALL ON FUNCTION public.tb7000_scoped_hold_for_form(uuid,varchar,text,text,integer,integer,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.tb7000_scoped_resume_form(uuid,varchar,integer,text,integer,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tb7000_scoped_hold_for_form(uuid,varchar,text,text,integer,integer,text,text) TO sigactiva_tb_preview;
GRANT EXECUTE ON FUNCTION public.tb7000_scoped_resume_form(uuid,varchar,integer,text,integer,integer,jsonb) TO sigactiva_tb_preview;
COMMIT;
