-- Separate queue: pilot devices and routes can never claim actual jobs.
CREATE TABLE public."SettlementActualJob" (
  "id" uuid PRIMARY KEY,
  "deviceId" text NOT NULL,
  "requestedBy" integer NOT NULL,
  "company" text NOT NULL CHECK ("company" IN ('2000','7000')),
  "year" integer NOT NULL CHECK ("year" BETWEEN 2000 AND 2099),
  "period" integer NOT NULL CHECK ("period" BETWEEN 1 AND 16),
  "workDate" date NOT NULL,
  "source" text NOT NULL DEFAULT 'MANUAL' CHECK ("source" IN ('MANUAL','SCHEDULE')),
  "status" text NOT NULL DEFAULT 'QUEUED'
    CHECK ("status" IN ('QUEUED','RUNNING','POSTING','DONE','UNVERIFIED','EXPIRED')),
  "leaseHash" text,
  "leaseUntil" timestamptz,
  "manifestHash" text CHECK ("manifestHash" IS NULL OR "manifestHash" ~ '^[0-9a-f]{64}$'),
  "preparedOrderCount" integer CHECK ("preparedOrderCount" IS NULL OR "preparedOrderCount">0),
  "postingGrantedAt" timestamptz,
  "result" jsonb,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("company","year","period","workDate")
);
CREATE INDEX "settlement_actual_device_history" ON public."SettlementActualJob" ("deviceId","createdAt" DESC);
CREATE UNIQUE INDEX "settlement_actual_one_active" ON public."SettlementActualJob" ("deviceId")
  WHERE "status" IN ('RUNNING','POSTING','UNVERIFIED');
ALTER TABLE public."SettlementActualJob" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."SettlementActualJob" FROM PUBLIC, anon, authenticated;
