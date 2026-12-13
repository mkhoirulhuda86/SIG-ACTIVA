-- Manual verified Stage session only. Run psql ON_ERROR_STOP=1.
-- stage_payload is privately reviewed configuration metadata, not financial data.
-- Independently supply approved_sha256. Default is ROLLBACK.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
SET LOCAL sigactiva.tb7000_scope_payload=:'stage_payload';
SET LOCAL sigactiva.tb7000_scope_digest=:'approved_sha256';

DO $stage$
DECLARE
  v jsonb:=pg_catalog.current_setting('sigactiva.tb7000_scope_payload')::jsonb;
  digest text:=pg_catalog.current_setting('sigactiva.tb7000_scope_digest');
  defs jsonb; stable jsonb; owner_id int; device_id varchar(36); company_id int; period_id int;
  y int; m int; start_day date; last_day date; expiry timestamptz;
  expected int; inserted int; policy_prefix text; snapshot_note text; job_scope jsonb; slot_predicate text; job_predicate text; enqueue_predicate text; update_predicate text;
BEGIN
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='sigactiva_tb_preview' AND NOT rolbypassrls AND NOT rolsuper)
     OR NOT EXISTS(SELECT FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='cost_tb_agent_jobs'
          AND policyname='tb_oct_2026_job_enqueue' AND 'sigactiva_tb_preview'=ANY(roles))
     OR NOT EXISTS(SELECT FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='desktop_agent_devices'
          AND policyname='tb_compact_staging_device' AND 'sigactiva_tb_preview'=ANY(roles))
     OR (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relrowsecurity AND c.relname IN
         ('cost_tb_agent_jobs','cost_periods','cost_coa_mappings','cost_uploads','cost_adjustments','desktop_agent_devices'))<>6
  THEN RAISE EXCEPTION 'Isolated Stage role and required RLS are not installed'; END IF;

  IF pg_catalog.jsonb_typeof(v) IS DISTINCT FROM 'object' OR
     NOT(v ?& ARRAY['target','fiscalYear','fiscalPeriod','ownerId','deviceId','expiresAt','approvedCount','definitions']) OR
     (SELECT count(*) FROM pg_catalog.jsonb_object_keys(v))<>8 OR COALESCE(v->>'target','')<>'stage-tb7000-scoped-v1' OR
     COALESCE(v->>'fiscalYear','')!~'^(20[0-9]{2}|2100)$' OR COALESCE(v->>'fiscalPeriod','')!~'^([1-9]|1[0-2])$' OR
     COALESCE(v->>'ownerId','')!~'^[1-9][0-9]{0,8}$' OR
     COALESCE(v->>'deviceId','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR
     COALESCE(v->>'approvedCount','')!~'^[1-9][0-9]{0,3}$' OR
     COALESCE(digest,'')!~'^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'Invalid exact Stage payload'; END IF;
  y:=(v->>'fiscalYear')::int; m:=(v->>'fiscalPeriod')::int;
  owner_id:=(v->>'ownerId')::int; device_id:=v->>'deviceId'; expiry:=(v->>'expiresAt')::timestamptz;
  start_day:=pg_catalog.make_date(y,m,1); last_day:=(start_day+interval '1 month -1 day')::date;
  expected:=(v->>'approvedCount')::int; defs:=v->'definitions';
  IF start_day>(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date OR
     expiry IS NULL OR expiry<=statement_timestamp() OR expiry>statement_timestamp()+interval '3 days' OR
     pg_catalog.jsonb_typeof(defs) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'Batas periode atau izin Stage tidak sah'; END IF;
  IF pg_catalog.jsonb_array_length(defs)<>expected OR EXISTS(
    SELECT FROM pg_catalog.jsonb_array_elements(defs) x(p)
    WHERE pg_catalog.jsonb_typeof(p) IS DISTINCT FROM 'object'
       OR NOT(p ?& ARRAY['source','coa','action','groupCode','natureCode'])
       OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(CASE WHEN pg_catalog.jsonb_typeof(p)='object' THEN p ELSE '{}'::jsonb END))<>5
       OR COALESCE(p->>'source','') NOT IN ('CC_ADUM','CC_PASAR','CC_PROD','CC_WHRPG')
       OR COALESCE(p->>'coa','')!~'^[0-9]{8}$'
       OR COALESCE(p->>'action','') NOT IN ('INCLUDE','EXCLUDE','RECLASS')
       OR (p->>'action' IN ('INCLUDE','RECLASS') AND
           (p->>'groupCode' IS DISTINCT FROM CASE p->>'source' WHEN 'CC_ADUM' THEN 'ADUM' WHEN 'CC_PASAR' THEN 'PASAR' ELSE 'HPP' END
             OR COALESCE(p->>'natureCode','')!~'^[A-Z0-9][A-Z0-9_]{0,49}$'))
       OR (p->>'action'='EXCLUDE' AND (p->>'groupCode' IS NOT NULL OR p->>'natureCode' IS NOT NULL))
  ) OR EXISTS(SELECT FROM pg_catalog.jsonb_array_elements(defs) p GROUP BY p->>'source',p->>'coa' HAVING count(*)<>1)
  THEN RAISE EXCEPTION 'Invalid or ambiguous approved mapping definition'; END IF;
  SELECT pg_catalog.jsonb_agg(p ORDER BY p->>'source' COLLATE "C",p->>'coa' COLLATE "C") INTO stable
    FROM pg_catalog.jsonb_array_elements(defs) p;
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.jsonb_build_object('companyCode','7000','fiscalYear',y,'fiscalPeriod',m,'definitions',stable)::text,'UTF8')),'hex')<>digest
  THEN RAISE EXCEPTION 'Approved Stage mapping digest mismatch'; END IF;

  IF NOT EXISTS(SELECT FROM public.users u WHERE u.id=owner_id AND u.role::text='STAFF_ACCOUNTING' AND u."isApproved")
     OR NOT EXISTS(SELECT FROM public.desktop_agent_devices d WHERE d.id=device_id AND d."revokedAt" IS NULL)
  THEN RAISE EXCEPTION 'Exact approved Stage actor or paired device is unavailable'; END IF;
  SELECT c.id INTO STRICT company_id FROM public.cost_companies c WHERE c."companyCode"='7000' AND c.active;
  LOCK TABLE public.cost_periods,public.cost_coa_mappings IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS(SELECT FROM public.cost_periods p WHERE p."companyId"=company_id AND p."fiscalYear"=y AND p."fiscalPeriod"=m)
     OR EXISTS(SELECT FROM public.cost_coa_mappings r WHERE r."companyId"=company_id AND r.active
       AND r."validFrom"<=last_day AND (r."validTo" IS NULL OR r."validTo">=start_day))
  THEN RAISE EXCEPTION 'Exact Stage slot or overlapping mappings already exist; not replacing them'; END IF;

  IF EXISTS(SELECT FROM pg_catalog.jsonb_array_elements(stable) p
     WHERE (SELECT count(*) FROM public.cost_coas a
       LEFT JOIN public.cost_groups g ON g."companyId"=company_id AND g.code=p->>'groupCode' AND g.active
       LEFT JOIN public.cost_natures n ON n."costGroupId"=g.id AND n.code=p->>'natureCode' AND n.active
       WHERE a."coaCode"=p->>'coa' AND a.active AND
         (p->>'groupCode' IS NULL OR (g.id IS NOT NULL AND n.id IS NOT NULL)))<>1)
  THEN RAISE EXCEPTION 'Missing or ambiguous active Stage GL or classification'; END IF;
  INSERT INTO public.cost_periods("companyId","fiscalYear","fiscalPeriod","periodStart","periodEnd",status,"updatedAt")
  VALUES(company_id,y,m,start_day,last_day,'NOT_STARTED',statement_timestamp()) RETURNING id INTO period_id;

  policy_prefix:='tb7000_sc_'||y::text||pg_catalog.lpad(m::text,2,'0');
  snapshot_note:='Stage TB7000 scoped approved definition snapshot: '||to_char(start_day,'YYYY-MM');
  INSERT INTO public.cost_coa_mappings("companyId","sourceLogicalCode","coaId","mappingAction","costGroupId","natureId",
    "validFrom","validTo",note,active,"createdById","updatedAt")
  SELECT company_id,p->>'source',a.id,(p->>'action')::public."CostMappingAction",g.id,n.id,start_day,last_day,
    snapshot_note,true,owner_id,statement_timestamp()
  FROM pg_catalog.jsonb_array_elements(stable) p
  JOIN public.cost_coas a ON a."coaCode"=p->>'coa' AND a.active
  LEFT JOIN public.cost_groups g ON g."companyId"=company_id AND g.code=p->>'groupCode' AND g.active
  LEFT JOIN public.cost_natures n ON n."costGroupId"=g.id AND n.code=p->>'natureCode' AND n.active;
  GET DIAGNOSTICS inserted=ROW_COUNT;
  IF inserted<>expected THEN RAISE EXCEPTION 'Stage did not insert all approved definitions'; END IF;

  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_periods FOR SELECT TO sigactiva_tb_preview USING (id=%L AND "companyId"=%L AND statement_timestamp()<%L::timestamptz)',
    policy_prefix||'_period',period_id,company_id,expiry);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_coa_mappings FOR SELECT TO sigactiva_tb_preview USING ("companyId"=%L AND "validFrom"=%L::date AND "validTo"=%L::date AND note=%L AND active AND statement_timestamp()<%L::timestamptz)',
    policy_prefix||'_mapping',company_id,start_day,last_day,snapshot_note,expiry);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_adjustments FOR SELECT TO sigactiva_tb_preview USING ("periodId"=%L AND statement_timestamp()<%L::timestamptz)',
    policy_prefix||'_adjustment',period_id,expiry);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_uploads FOR SELECT TO sigactiva_tb_preview USING ("periodId"=%L AND statement_timestamp()<%L::timestamptz)',
    policy_prefix||'_upload_ref',period_id,expiry);

  job_scope:=pg_catalog.jsonb_build_object('companyCode','7000','fiscalYear',y,'fiscalPeriod',m);
  slot_predicate:=pg_catalog.format('"companyCode"=''7000'' AND "fiscalYear"=%L AND "fiscalPeriod"=%L',y,m);
  job_predicate:=pg_catalog.format($policy$
    (%s) AND "deviceId"=%L AND "requestedById"=%L AND statement_timestamp()<%L::timestamptz
    AND "compactPlan"->'scope'=%L::jsonb AND "compactPlan"->'needsForm'='true'::jsonb
    AND "compactPlan"->'scopedForm'='true'::jsonb AND "compactPlan"->>'revision'=%L
    AND NOT ("compactPlan" ?| ARRAY['simulationMode','workbookRevision','formResume'])
    AND EXISTS (SELECT FROM public.desktop_agent_devices d WHERE d.id=%L AND d."revokedAt" IS NULL)
    AND EXISTS (SELECT FROM public.users u WHERE u.id=%L AND u.role::text='STAFF_ACCOUNTING' AND u."isApproved")
  $policy$,slot_predicate,device_id,owner_id,expiry,job_scope,period_id,device_id,owner_id);

  enqueue_predicate:=job_predicate||' AND status=''QUEUED'' AND summary IS NULL AND "leaseHash" IS NULL AND "leaseUntil" IS NULL
    AND "completedAt" IS NULL AND "resultHash" IS NULL AND "objectKey" IS NULL AND "compactPacket" IS NULL';
  update_predicate:=job_predicate||' AND status IN (''QUEUED'',''RUNNING'',''WAITING_FORM'',''REVIEW'',''FAILED'')';
  -- Restrict any other permissive policy only for THIS slot; October and the other company are untouched.
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_tb_agent_jobs AS RESTRICTIVE FOR SELECT TO sigactiva_tb_preview USING (NOT (%s) OR (%s))',policy_prefix||'_read_fence',slot_predicate,job_predicate);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_tb_agent_jobs AS RESTRICTIVE FOR INSERT TO sigactiva_tb_preview WITH CHECK (NOT (%s) OR (%s))',policy_prefix||'_insert_fence',slot_predicate,enqueue_predicate);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_tb_agent_jobs AS RESTRICTIVE FOR UPDATE TO sigactiva_tb_preview USING (NOT (%s) OR (%s)) WITH CHECK (NOT (%s) OR (%s))',
    policy_prefix||'_update_fence',slot_predicate,job_predicate,slot_predicate,update_predicate);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_tb_agent_jobs AS RESTRICTIVE FOR DELETE TO sigactiva_tb_preview USING (NOT (%s))',policy_prefix||'_delete_fence',slot_predicate);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_tb_agent_jobs FOR SELECT TO sigactiva_tb_preview USING (%s)',policy_prefix||'_job_read',job_predicate);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_tb_agent_jobs FOR INSERT TO sigactiva_tb_preview WITH CHECK (%s)',policy_prefix||'_job_enqueue',enqueue_predicate);
  EXECUTE pg_catalog.format('CREATE POLICY %I ON public.cost_tb_agent_jobs FOR UPDATE TO sigactiva_tb_preview USING (%s) WITH CHECK (%s)',policy_prefix||'_job_update',job_predicate,update_predicate);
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
