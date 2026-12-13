-- Run only from a separately verified read-only metadata session.
-- The export contains definitions, not IDs, amounts, workbook paths or adjustments.
WITH source AS (
 SELECT pg_catalog.jsonb_build_object('source',m."sourceLogicalCode",'coa',a."coaCode",
   'action',m."mappingAction"::text,'groupCode',g.code,'natureCode',n.code) AS def
 FROM public.cost_coa_mappings m JOIN public.cost_companies c ON c.id=m."companyId"
 JOIN public.cost_coas a ON a.id=m."coaId"
 LEFT JOIN public.cost_groups g ON g.id=m."costGroupId"
 LEFT JOIN public.cost_natures n ON n.id=m."natureId"
 WHERE c."companyCode"='2000' AND c.active AND m.active AND m."validFrom"<=DATE '2026-09-01'
   AND (m."validTo" IS NULL OR m."validTo">=DATE '2026-09-01')
), stable AS (
 SELECT pg_catalog.jsonb_agg(def ORDER BY def->>'source' COLLATE "C",def->>'coa' COLLATE "C") AS definitions,
        count(*) AS mapping_count,count(DISTINCT (def->>'source',def->>'coa')) AS logical_key_count
 FROM source
)
SELECT mapping_count,logical_key_count,
 pg_catalog.md5(definitions::text) AS definitions_md5,
 definitions
FROM stable;
