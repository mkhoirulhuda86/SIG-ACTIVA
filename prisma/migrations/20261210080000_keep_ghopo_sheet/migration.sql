-- Keep only the processed GHOPO sheet; no original workbook or backing sheets.
ALTER TABLE "cost_plant_closings" ADD COLUMN "ghopo_sheet" BYTEA CHECK (octet_length("ghopo_sheet") <= 250000);
ALTER TABLE "cost_plant_closing_lines" ADD COLUMN "cost_type" VARCHAR(8), ADD COLUMN "cost_group" VARCHAR(100);