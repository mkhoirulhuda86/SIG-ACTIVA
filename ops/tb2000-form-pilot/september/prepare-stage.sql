-- MANUAL / Stage only. Not a Prisma migration; do not run on Production.
-- psql callers must use ON_ERROR_STOP and separately verify the connection
-- target against the dedicated Stage project. Inputs remain outside the repo.
-- Default is a full transactional dry run. Commit requires explicit apply_stage=true.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
SET LOCAL sigactiva.tb_sep_2000 = :'stage_payload';

DO $stage$
DECLARE
 v jsonb:=pg_catalog.current_setting('sigactiva.tb_sep_2000')::jsonb;
 defs jsonb;
 normalized jsonb;
 owner_id integer;
 device_id varchar(36);
 company_id integer;
 scope_period_id integer;
 expiry timestamptz;
 expected integer;
 added integer;
 scope_predicate text;
BEGIN
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='sigactiva_tb_preview' AND NOT rolbypassrls AND NOT rolsuper)
    OR NOT EXISTS(SELECT FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='cost_tb_agent_jobs'
      AND policyname='tb_oct_2026_job_enqueue' AND 'sigactiva_tb_preview'=ANY(roles))
    OR NOT EXISTS(SELECT FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='desktop_agent_devices'
      AND policyname='tb_compact_staging_device' AND 'sigactiva_tb_preview'=ANY(roles))
 THEN RAISE EXCEPTION 'Expected isolated Stage role and policies are not installed'; END IF;

 IF pg_catalog.jsonb_typeof(v) IS DISTINCT FROM 'object' OR
    NOT (v ?& ARRAY['target','ownerId','deviceId','expiresAt','approvedCount','approvedMd5','definitions']) OR
    (SELECT count(*) FROM pg_catalog.jsonb_object_keys(v))<>7 OR COALESCE(v->>'target','')<>'stage-tb2000-2026-09' OR
    COALESCE(v->>'ownerId','') !~ '^[1-9][0-9]{0,8}$' OR
    COALESCE(v->>'deviceId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR
    COALESCE(v->>'approvedMd5','') !~ '^[a-f0-9]{32}$' OR COALESCE(v->>'approvedCount','') <> '176'
 THEN RAISE EXCEPTION 'Invalid September staging payload'; END IF;
 owner_id:=(v->>'ownerId')::integer; device_id:=v->>'deviceId'; expected:=(v->>'approvedCount')::integer;
 expiry:=(v->>'expiresAt')::timestamptz; defs:=v->'definitions';
 IF expiry IS NULL OR expiry<=statement_timestamp() OR expiry>statement_timestamp()+interval '3 days' OR
    pg_catalog.jsonb_typeof(defs) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Missing or expired bounded Stage approval'; END IF;
 IF pg_catalog.jsonb_array_length(defs)<>expected OR EXISTS(
   SELECT 1 FROM pg_catalog.jsonb_array_elements(defs) AS x(p)
   WHERE pg_catalog.jsonb_typeof(p) IS DISTINCT FROM 'object' OR NOT(p ?& ARRAY['source','coa','action','groupCode','natureCode'])
     OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(CASE WHEN pg_catalog.jsonb_typeof(p)='object' THEN p ELSE '{}'::jsonb END))<>5
     OR COALESCE(p->>'source','') NOT IN ('CC_ADUM','CC_PASAR') OR COALESCE(p->>'coa','')!~'^[0-9]{8}$'
     OR COALESCE(p->>'action','') NOT IN ('INCLUDE','EXCLUDE')
     OR (p->>'action'='INCLUDE' AND (p->>'groupCode' IS DISTINCT FROM substring(p->>'source' FROM 4) OR
         COALESCE(p->>'natureCode','')!~'^[A-Z][A-Z0-9_]{1,49}$'))
     OR (p->>'action'='EXCLUDE' AND (p->>'groupCode' IS NOT NULL OR p->>'natureCode' IS NOT NULL))
 ) OR EXISTS(
   SELECT FROM pg_catalog.jsonb_array_elements(defs) p GROUP BY p->>'source',p->>'coa' HAVING count(*)<>1
 ) THEN RAISE EXCEPTION 'Invalid or ambiguous approved mapping definition'; END IF;
 SELECT pg_catalog.jsonb_agg(p ORDER BY p->>'source' COLLATE "C",p->>'coa' COLLATE "C") INTO normalized
 FROM pg_catalog.jsonb_array_elements(defs) p;
 IF pg_catalog.md5(normalized::text)<>v->>'approvedMd5'
 OR (SELECT count(*) FROM pg_catalog.jsonb_array_elements(normalized) p WHERE p->>'source'='CC_ADUM' AND p->>'action'='INCLUDE')<>107
 OR (SELECT count(*) FROM pg_catalog.jsonb_array_elements(normalized) p WHERE p->>'source'='CC_ADUM' AND p->>'action'='EXCLUDE')<>8
 OR (SELECT count(*) FROM pg_catalog.jsonb_array_elements(normalized) p WHERE p->>'source'='CC_PASAR' AND p->>'action'='INCLUDE')<>59
 OR (SELECT count(*) FROM pg_catalog.jsonb_array_elements(normalized) p WHERE p->>'source'='CC_PASAR' AND p->>'action'='EXCLUDE')<>2
 THEN RAISE EXCEPTION 'Approved logical mapping digest does not match the supplied definition set'; END IF;

 IF NOT EXISTS(SELECT FROM public.users u WHERE u.id=owner_id AND u.role::text='STAFF_ACCOUNTING' AND u."isApproved")
    OR NOT EXISTS(SELECT FROM public.desktop_agent_devices d WHERE d.id=device_id AND d."revokedAt" IS NULL)
 THEN RAISE EXCEPTION 'Exact approved Stage actor or paired device is unavailable'; END IF;

 SELECT c.id INTO STRICT company_id FROM public.cost_companies c WHERE c."companyCode"='2000' AND c.active;
 IF EXISTS(SELECT FROM public.cost_periods p WHERE p."companyId"=company_id AND p."fiscalYear"=2026 AND p."fiscalPeriod"=9)
 OR EXISTS(SELECT FROM public.cost_coa_mappings m WHERE m."companyId"=company_id AND m.active AND
   m."validFrom" <= DATE '2026-09-30' AND (m."validTo" IS NULL OR m."validTo">=DATE '2026-09-01'))
 THEN RAISE EXCEPTION 'September slot or overlapping effective mapping already exists; no change allowed'; END IF;

 -- Require every code to translate onto an unambiguous active Stage target.
 IF (SELECT count(*) FROM pg_catalog.jsonb_array_elements(normalized) p
   JOIN public.cost_coas a ON a."coaCode"=p->>'coa' AND a.active
   LEFT JOIN public.cost_groups g ON g."companyId"=company_id AND g.code=p->>'groupCode' AND g.active
   LEFT JOIN public.cost_natures n ON n."costGroupId"=g.id AND n.code=p->>'natureCode' AND n.active
   WHERE p->>'groupCode' IS NULL OR (g.id IS NOT NULL AND n.id IS NOT NULL))<>expected
 THEN RAISE EXCEPTION 'Approved GL or classification is missing from Stage master'; END IF;

 INSERT INTO public.cost_periods("companyId","fiscalYear","fiscalPeriod","periodStart","periodEnd",status,"updatedAt")
 VALUES(company_id,2026,9,DATE '2026-09-01',DATE '2026-09-30','NOT_STARTED',statement_timestamp())
 RETURNING id INTO scope_period_id;

 INSERT INTO public.cost_coa_mappings("companyId","sourceLogicalCode","coaId","mappingAction","costGroupId","natureId",
   "validFrom","validTo",note,active,"createdById","updatedAt")
 SELECT company_id,p->>'source',a.id,(p->>'action')::public."CostMappingAction",g.id,n.id,DATE '2026-09-01',
   DATE '2026-09-30','Stage TB2000 September approved mapping snapshot',true,owner_id,statement_timestamp()
 FROM pg_catalog.jsonb_array_elements(normalized) p
 JOIN public.cost_coas a ON a."coaCode"=p->>'coa' AND a.active
 LEFT JOIN public.cost_groups g ON g."companyId"=company_id AND g.code=p->>'groupCode' AND g.active
 LEFT JOIN public.cost_natures n ON n."costGroupId"=g.id AND n.code=p->>'natureCode' AND n.active;
 GET DIAGNOSTICS added=ROW_COUNT;
 IF added<>expected THEN RAISE EXCEPTION 'Not all approved mappings were inserted'; END IF;

 EXECUTE pg_catalog.format('CREATE POLICY tb_sep_2000_stage_period ON public.cost_periods FOR SELECT TO sigactiva_tb_preview USING (id=%L AND "companyId"=%L AND "fiscalYear"=2026 AND "fiscalPeriod"=9 AND statement_timestamp()<%L::timestamptz)',
   scope_period_id,company_id,expiry);
 EXECUTE pg_catalog.format('CREATE POLICY tb_sep_2000_stage_mappings ON public.cost_coa_mappings FOR SELECT TO sigactiva_tb_preview USING ("companyId"=%L AND "validFrom"=DATE ''2026-09-01'' AND "validTo"=DATE ''2026-09-30'' AND note=''Stage TB2000 September approved mapping snapshot'' AND active AND statement_timestamp()<%L::timestamptz)',
   company_id,expiry);
 EXECUTE pg_catalog.format('CREATE POLICY tb_sep_2000_stage_adjustments ON public.cost_adjustments FOR SELECT TO sigactiva_tb_preview USING ("periodId"=%L AND statement_timestamp()<%L::timestamptz)',
   scope_period_id,expiry);
 EXECUTE pg_catalog.format('CREATE POLICY tb_sep_2000_stage_upload_refs ON public.cost_uploads FOR SELECT TO sigactiva_tb_preview USING ("periodId"=%L AND statement_timestamp()<%L::timestamptz)',
   scope_period_id,expiry);

 scope_predicate:=pg_catalog.format($scope$
   "companyCode"='2000' AND "fiscalYear"=2026 AND "fiscalPeriod"=9
   AND "deviceId"=%L AND "requestedById"=%L AND statement_timestamp()<%L::timestamptz
   AND "compactPlan"->'scope'='{"companyCode":"2000","fiscalYear":2026,"fiscalPeriod":9}'::jsonb
   AND "compactPlan"->'needsForm'='true'::jsonb AND "compactPlan"->>'revision'=%L
   AND NOT ("compactPlan" ?| ARRAY['simulationMode','workbookRevision','formResume'])
   AND EXISTS (SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=%L AND d."revokedAt" IS NULL)
   AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=%L AND u.role::text='STAFF_ACCOUNTING' AND u."isApproved")
 $scope$,device_id,owner_id,expiry,scope_period_id::text,device_id,owner_id);

 EXECUTE 'CREATE POLICY tb_sep_2000_stage_job_read ON public.cost_tb_agent_jobs FOR SELECT TO sigactiva_tb_preview USING ('||scope_predicate||')';
 EXECUTE 'CREATE POLICY tb_sep_2000_stage_job_enqueue ON public.cost_tb_agent_jobs FOR INSERT TO sigactiva_tb_preview WITH CHECK ('||
   scope_predicate||' AND status=''QUEUED'' AND summary IS NULL AND "leaseHash" IS NULL AND "leaseUntil" IS NULL)';
 EXECUTE 'CREATE POLICY tb_sep_2000_stage_job_update ON public.cost_tb_agent_jobs FOR UPDATE TO sigactiva_tb_preview USING ('||
   scope_predicate||') WITH CHECK ('||scope_predicate||' AND status IN (''QUEUED'',''RUNNING'',''WAITING_FORM'',''REVIEW'',''FAILED''))';
END
$stage$;
\if :{?apply_stage}
  \if :apply_stage
    COMMIT;
  \else
    ROLLBACK;
  \endif
\else
  ROLLBACK;
\endif
