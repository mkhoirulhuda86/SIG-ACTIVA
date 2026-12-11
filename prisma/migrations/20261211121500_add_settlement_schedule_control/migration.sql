-- Additive. No production posting or cron registration.
CREATE TABLE public."SettlementScheduleControl" (
  "id" boolean PRIMARY KEY DEFAULT true CHECK ("id"),
  "revision" integer NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "paused" boolean NOT NULL DEFAULT true,
  "minuteOfDay" integer NOT NULL DEFAULT 480 CHECK ("minuteOfDay" BETWEEN 0 AND 1439),
  "daysMask" integer NOT NULL DEFAULT 31 CHECK ("daysMask" BETWEEN 1 AND 31),
  "excludedDates" text[] NOT NULL DEFAULT ARRAY[]::text[] CHECK (cardinality("excludedDates") <= 60),
  "updatedBy" integer,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public."SettlementScheduleControl" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."SettlementScheduleControl" FROM PUBLIC, anon, authenticated;
INSERT INTO public."SettlementScheduleControl" DEFAULT VALUES;
