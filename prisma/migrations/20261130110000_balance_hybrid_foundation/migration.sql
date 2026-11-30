-- Additive draft migration: hybrid snapshot metadata and typed aggregates.
-- No raw transaction JSON or raw transaction table in this migration.
-- Do not apply to production before the hybrid API and retention workflow pass UAT.
CREATE TABLE "balance_snapshots" (
 "id" UUID PRIMARY KEY, "asOf" DATE NOT NULL, "revision" INTEGER NOT NULL CHECK ("revision">0),
 "state" VARCHAR(16) NOT NULL DEFAULT 'STAGING' CHECK ("state" IN ('STAGING','READY','FAILED','CANCELLED')),
 "sourceName" VARCHAR(255) NOT NULL, "ownerId" INTEGER NOT NULL, "coverageHash" CHAR(64) NOT NULL,
 "rowCount" INTEGER NOT NULL DEFAULT 0 CHECK ("rowCount">=0), "compressedBytes" BIGINT NOT NULL DEFAULT 0 CHECK ("compressedBytes">=0),
 "reconciled" BOOLEAN NOT NULL DEFAULT false, "aggregateReady" BOOLEAN NOT NULL DEFAULT false, "rawAvailable" BOOLEAN NOT NULL DEFAULT false,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "readyAt" TIMESTAMP(3),
 CHECK ("state"<>'READY' OR ("reconciled" AND "aggregateReady" AND "readyAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "balance_snapshots_date_revision_key" ON "balance_snapshots"("asOf","revision");
CREATE INDEX "balance_snapshots_state_date_idx" ON "balance_snapshots"("state","asOf");
CREATE TABLE "balance_snapshot_scopes" (
 "snapshotId" UUID NOT NULL REFERENCES "balance_snapshots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "sheet" VARCHAR(30) NOT NULL, "companyCode" VARCHAR(20) NOT NULL, "expectedRows" INTEGER NOT NULL CHECK ("expectedRows">=0),
 PRIMARY KEY ("snapshotId","sheet","companyCode")
);
CREATE TABLE "balance_snapshot_scope_controls" (
 "snapshotId" UUID NOT NULL, "sheet" VARCHAR(30) NOT NULL, "companyCode" VARCHAR(20) NOT NULL, "currency" VARCHAR(10) NOT NULL,
 "expectedRows" INTEGER NOT NULL CHECK ("expectedRows">=0), "expectedSigned" DECIMAL(50,12) NOT NULL, "expectedGross" DECIMAL(50,12) NOT NULL,
 PRIMARY KEY ("snapshotId","sheet","companyCode","currency"),
 CONSTRAINT "balance_scope_control_scope_fk" FOREIGN KEY ("snapshotId","sheet","companyCode") REFERENCES "balance_snapshot_scopes"("snapshotId","sheet","companyCode") ON DELETE CASCADE ON UPDATE CASCADE,
 CHECK ("expectedGross">=abs("expectedSigned"))
);
CREATE TABLE "balance_archive_parts" (
 "snapshotId" UUID NOT NULL REFERENCES "balance_snapshots"("id") ON DELETE CASCADE ON UPDATE CASCADE, "partNo" INTEGER NOT NULL CHECK ("partNo">=0),
 "objectKey" VARCHAR(200) NOT NULL, "sheet" VARCHAR(30) NOT NULL, "companyCode" VARCHAR(20) NOT NULL,
 "rowCount" INTEGER NOT NULL CHECK ("rowCount">0 AND "rowCount"<=50000),
 "plainBytes" INTEGER NOT NULL CHECK ("plainBytes">0 AND "plainBytes"<=8388608),
 "compressedBytes" INTEGER NOT NULL CHECK ("compressedBytes">0 AND "compressedBytes"<=3145728), "sha256" CHAR(64) NOT NULL,
 "removedAt" TIMESTAMP(3), PRIMARY KEY ("snapshotId","partNo")
);
CREATE UNIQUE INDEX "balance_archive_object_key" ON "balance_archive_parts"("objectKey");
CREATE INDEX "balance_archive_scope_idx" ON "balance_archive_parts"("snapshotId","sheet","companyCode");
CREATE TABLE "balance_archive_part_controls" (
 "snapshotId" UUID NOT NULL, "partNo" INTEGER NOT NULL, "currency" VARCHAR(10) NOT NULL,
 "rowCount" INTEGER NOT NULL CHECK ("rowCount">0), "signed" DECIMAL(50,12) NOT NULL, "gross" DECIMAL(50,12) NOT NULL,
 PRIMARY KEY ("snapshotId","partNo","currency"),
 CONSTRAINT "balance_archive_control_part_fk" FOREIGN KEY ("snapshotId","partNo") REFERENCES "balance_archive_parts"("snapshotId","partNo") ON DELETE CASCADE ON UPDATE CASCADE,
 CHECK ("gross">=abs("signed"))
);
CREATE TABLE "balance_snapshot_aggregates" (
 "id" BIGSERIAL PRIMARY KEY, "snapshotId" UUID NOT NULL REFERENCES "balance_snapshots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "companyCode" VARCHAR(20) NOT NULL, "glAccount" VARCHAR(40) NOT NULL, "documentType" VARCHAR(20) NOT NULL,
 "customerKey" VARCHAR(80) NOT NULL, "vendorKey" VARCHAR(80) NOT NULL, "postingYear" CHAR(4) NOT NULL, "agingBand" VARCHAR(16) NOT NULL,
 "polarity" VARCHAR(4) NOT NULL CHECK ("polarity" IN ('NEG','POS','ZERO')), "currency" VARCHAR(10) NOT NULL,
 "lines" INTEGER NOT NULL CHECK ("lines">0), "signed" DECIMAL(50,12) NOT NULL, "gross" DECIMAL(50,12) NOT NULL CHECK ("gross">=abs("signed"))
);
CREATE UNIQUE INDEX "balance_snapshot_agg_dims_key" ON "balance_snapshot_aggregates"("snapshotId","companyCode","glAccount","documentType","customerKey","vendorKey","postingYear","agingBand","polarity","currency");
CREATE INDEX "balance_snapshot_agg_scope_idx" ON "balance_snapshot_aggregates"("snapshotId","companyCode","glAccount");
CREATE TABLE "balance_snapshot_months" (
 "month" CHAR(7) PRIMARY KEY CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 "snapshotId" UUID NOT NULL REFERENCES "balance_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "balance_snapshot_month_snapshot_key" ON "balance_snapshot_months"("snapshotId");
-- App server is the only access layer. No direct browser/Data API policies.
ALTER TABLE public.balance_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_snapshot_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_snapshot_scope_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_archive_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_archive_part_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_snapshot_aggregates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_snapshot_months ENABLE ROW LEVEL SECURITY;
