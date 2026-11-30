-- Isolated additive migration. Apply in staging first.
CREATE TABLE "balance_imports" (
 "id" UUID PRIMARY KEY, "baseline" DATE NOT NULL, "movement" DATE NOT NULL,
 "sourceName" VARCHAR(255) NOT NULL, "expected" JSONB NOT NULL, "state" VARCHAR(16) NOT NULL DEFAULT 'STAGING',
 "ownerId" INTEGER NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "readyAt" TIMESTAMP(3),
 CHECK ("movement">="baseline"), CHECK ("state" IN ('STAGING','READY','CANCELLED'))
);
CREATE INDEX "balance_imports_ownerId_createdAt_idx" ON "balance_imports"("ownerId","createdAt");
CREATE TABLE "balance_import_batches" (
 "importId" UUID NOT NULL REFERENCES "balance_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "batchNo" INTEGER NOT NULL CHECK ("batchNo">=0), "digest" VARCHAR(64) NOT NULL, "rowCount" INTEGER NOT NULL CHECK ("rowCount">0),
 PRIMARY KEY("importId","batchNo")
);
CREATE TABLE "balance_raw_rows" (
 "importId" UUID NOT NULL REFERENCES "balance_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "sourceSheet" VARCHAR(30) NOT NULL, "sourceRow" INTEGER NOT NULL CHECK ("sourceRow">=3),
 "companyCode" VARCHAR(20) NOT NULL, "documentNumber" VARCHAR(40) NOT NULL, "glAccount" VARCHAR(40) NOT NULL,
 "customerKey" VARCHAR(80) NOT NULL, "vendorKey" VARCHAR(80) NOT NULL,
 "postingDate" DATE NOT NULL, "clearingDate" DATE, "amountLocal" DECIMAL(38,12) NOT NULL, "localCurrency" VARCHAR(10) NOT NULL,
 "raw" JSONB NOT NULL, PRIMARY KEY("importId","sourceSheet","sourceRow")
);
CREATE INDEX "balance_raw_rows_importId_companyCode_glAccount_postingDate_idx" ON "balance_raw_rows"("importId","companyCode","glAccount","postingDate");
CREATE INDEX "balance_raw_rows_importId_customerKey_idx" ON "balance_raw_rows"("importId","customerKey");
CREATE INDEX "balance_raw_rows_importId_vendorKey_idx" ON "balance_raw_rows"("importId","vendorKey");
CREATE TABLE "balance_party_master" (
 "code" VARCHAR(80) PRIMARY KEY,"name" VARCHAR(255) NOT NULL,"category" VARCHAR(100) NOT NULL,"revision" INTEGER NOT NULL DEFAULT 1,
 "updatedBy" INTEGER NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "balance_account_master" (
 "gl" VARCHAR(40) PRIMARY KEY,"group" VARCHAR(150) NOT NULL,"normalSide" VARCHAR(1) NOT NULL CHECK ("normalSide" IN ('D','C')),
 "revision" INTEGER NOT NULL DEFAULT 1,"updatedBy" INTEGER NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "balance_master_audit" (
 "id" BIGSERIAL PRIMARY KEY,"kind" VARCHAR(16) NOT NULL,"code" VARCHAR(80) NOT NULL,"before" JSONB,"after" JSONB NOT NULL,
 "actorId" INTEGER NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "balance_master_audit_kind_code_createdAt_idx" ON "balance_master_audit"("kind","code","createdAt");
