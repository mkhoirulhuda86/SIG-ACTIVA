ALTER TABLE "balance_imports" ADD COLUMN "received" JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE "balance_imports" ADD COLUMN "expectedTotals" JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE "balance_imports" i SET "received" = c.counts FROM (
 SELECT "importId", jsonb_object_agg("sourceSheet", n) AS counts FROM (
  SELECT "importId", "sourceSheet", count(*)::int AS n FROM "balance_raw_rows" GROUP BY 1,2
 ) q GROUP BY 1
) c WHERE c."importId"=i.id;
