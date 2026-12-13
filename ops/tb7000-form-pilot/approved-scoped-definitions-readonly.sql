-- Metadata only, run from a separately verified read-only source.
-- Reject the snapshot unless counts match, all targets are active, and drift is zero.
WITH scope AS (
 SELECT :'fiscal_year'::int y, :'fiscal_period'::int m
), dates AS (
 SELECT y,m,make_date(y,m,1) first_day,(make_date(y,m,1)+interval '1 month -1 day')::date last_day FROM scope
), source AS (
 SELECT d.*,r."validFrom" starts,r."validTo" ends,
   jsonb_build_object('source',r."sourceLogicalCode",'coa',a."coaCode",
     'action',r."mappingAction"::text,'groupCode',g.code,'natureCode',n.code) def,
   coalesce(a.active AND CASE WHEN r."mappingAction"::text='EXCLUDE'
     THEN g.id IS NULL AND n.id IS NULL
     ELSE g.active AND n.active AND g."companyId"=c.id AND n."costGroupId"=g.id END,false) valid_target
 FROM dates d JOIN public.cost_companies c ON c."companyCode"='7000' AND c.active
 JOIN public.cost_coa_mappings r ON r."companyId"=c.id AND r.active
   AND r."validFrom"<=d.last_day AND (r."validTo" IS NULL OR r."validTo">=d.first_day)
 JOIN public.cost_coas a ON a.id=r."coaId"
 LEFT JOIN public.cost_groups g ON g.id=r."costGroupId"
 LEFT JOIN public.cost_natures n ON n.id=r."natureId"
), approved AS (
 SELECT count(*) FILTER(WHERE starts<=first_day) opening_rows,
  count(*) FILTER(WHERE ends IS NULL OR ends>=last_day) closing_rows,
  count(DISTINCT (def->>'source',def->>'coa')) FILTER(WHERE starts<=first_day) logical_keys,
  count(*) FILTER(WHERE starts>first_day OR (ends IS NOT NULL AND ends<last_day)) intramonth_events,
  count(*) FILTER(WHERE NOT valid_target) invalid_targets,
  jsonb_agg(def ORDER BY def->>'source' COLLATE "C",def->>'coa' COLLATE "C") FILTER(WHERE starts<=first_day) AS definitions
 FROM source
)
SELECT approved.*,
 CASE WHEN opening_rows>0 AND opening_rows=closing_rows AND opening_rows=logical_keys AND intramonth_events=0 AND invalid_targets=0
  THEN encode(sha256(convert_to(
    jsonb_build_object('companyCode','7000','fiscalYear',y,'fiscalPeriod',m,'definitions',definitions)::text,'UTF8')),'hex')
 END AS approved_sha256
FROM approved CROSS JOIN dates;
