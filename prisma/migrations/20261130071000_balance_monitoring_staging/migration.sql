-- Unreleased draft revised: master tables only. Raw transactions use private compressed archives.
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

ALTER TABLE public.balance_party_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_account_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balance_master_audit ENABLE ROW LEVEL SECURITY;
