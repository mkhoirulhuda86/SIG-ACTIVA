-- Manual Settlement Test Run pilot; no production posting path.
CREATE TABLE "SettlementPilotJob" (
  "id" uuid PRIMARY KEY,
  "deviceId" text NOT NULL,
  "requestedBy" integer NOT NULL,
  "company" text NOT NULL CHECK ("company" IN ('7000','2000')),
  "year" integer NOT NULL CHECK ("year" BETWEEN 2000 AND 2099),
  "period" integer NOT NULL CHECK ("period" BETWEEN 1 AND 16),
  "status" text NOT NULL DEFAULT 'QUEUED' CHECK ("status" IN ('QUEUED','RUNNING','DONE','UNVERIFIED')),
  "leaseHash" text,
  "leaseUntil" timestamptz,
  "result" jsonb,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "settlement_pilot_active_device"
  ON "SettlementPilotJob" ("deviceId") WHERE "status" IN ('QUEUED','RUNNING','UNVERIFIED');
CREATE INDEX "settlement_pilot_device_history"
  ON "SettlementPilotJob" ("deviceId", "createdAt" DESC);
ALTER TABLE "SettlementPilotJob" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "SettlementPilotJob" FROM anon, authenticated;
