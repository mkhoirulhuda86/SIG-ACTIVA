-- Separate presentation source: no changes to Engine 1, Engine 2 or other modules.
CREATE TABLE "cost_plant_closings" (
    "id" SERIAL PRIMARY KEY,
    "period" VARCHAR(7) NOT NULL UNIQUE CHECK ("period" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
    "source" VARCHAR(180) NOT NULL,
    "sheet" VARCHAR(40) NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "published_by" INTEGER NOT NULL,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "cost_plant_closing_lines" (
    "closing_id" INTEGER NOT NULL REFERENCES "cost_plant_closings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "plant" VARCHAR(4) NOT NULL CHECK ("plant" ~ '^[0-9]{4}$'),
    "plant_name" VARCHAR(120) NOT NULL,
    "account" VARCHAR(8) NOT NULL CHECK ("account" ~ '^[0-9]{8}$'),
    "account_name" VARCHAR(180) NOT NULL,
    "amount_idr" DECIMAL(20,2) NOT NULL,
    PRIMARY KEY ("closing_id", "plant", "account")
);
ALTER TABLE "cost_plant_closings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cost_plant_closing_lines" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "cost_plant_closings", "cost_plant_closing_lines" FROM anon, authenticated;
