-- Apply only after the typed Stage checkpoint; preserves hold and old October functions.
-- The prior scoped invoker EXECUTE ACL is retained; this upgrade makes no grants.
BEGIN;
DO $stage$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname='sigactiva_tb_preview' AND NOT rolbypassrls AND NOT rolsuper)
 OR NOT EXISTS (SELECT FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='cost_tb_agent_jobs'
       AND policyname='tb_oct_2026_job_enqueue' AND 'sigactiva_tb_preview'=ANY(roles))
 THEN RAISE EXCEPTION 'Expected isolated Stage checkpoint environment is absent'; END IF;
 IF NOT EXISTS (
   SELECT FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.tb7000_scoped_resume_form(uuid,character varying,integer,text,integer,integer,jsonb)') AND NOT prosecdef
 ) THEN RAISE EXCEPTION 'Install the scoped Stage invoker checkpoint first'; END IF;
END
$stage$;

CREATE OR REPLACE FUNCTION public.tb7000_scoped_resume_form(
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
   AND NOT (inputs ?| ARRAY['provenance','dmoInactivity'])
   AND (inputs->'dmoNoProductionGi') IS NOT DISTINCT FROM (j.summary#>'{formCapture,dmoNoProductionGi}')
   AND CASE WHEN pg_catalog.jsonb_typeof(inputs->'prices') IS DISTINCT FROM 'array' THEN false
     WHEN j.summary#>'{formCapture,dmoNoProductionGi}' IS NULL THEN
       pg_catalog.jsonb_array_length(inputs->'prices')=2
     ELSE
       pg_catalog.jsonb_typeof(j.summary#>'{formCapture,dmoNoProductionGi}')='object'
       AND pg_catalog.jsonb_array_length(inputs->'prices')=1
       AND inputs#>>'{giCorrection,rule}'='NO_GI_CORRECTION'
       AND (inputs#>>'{dmoNoProductionGi,sourceSha256}')=source_sha
       AND (inputs#>>'{dmoNoProductionGi,kob1Sha256}')=source_sha
       AND (inputs#>>'{dmoNoProductionGi,jobId}')=target_job::text
       AND (inputs#>'{dmoNoProductionGi,scope}')=j."compactPlan"->'scope'
       AND (inputs#>>'{dmoNoProductionGi,postingFrom}')=pg_catalog.to_char(f.first,'YYYY-MM-DD')
       AND (inputs#>>'{dmoNoProductionGi,postingTo}')=pg_catalog.to_char(f.first+interval '1 month -1 day','YYYY-MM-DD')
       AND pg_catalog.regexp_replace(inputs#>>'{prices,0,material}','-','','g')
           <>pg_catalog.regexp_replace(inputs#>>'{dmoNoProductionGi,material}','-','','g')
   END
   AND pg_catalog.pg_column_size(inputs)<=65536
   AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=target_device AND d."revokedAt" IS NULL)
  RETURNING j.id
 ) SELECT EXISTS(SELECT 1 FROM resumed);
$$;

COMMIT;
