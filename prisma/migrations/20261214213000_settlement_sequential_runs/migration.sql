BEGIN;
SET LOCAL lock_timeout = '5s';

-- Allow a fresh operator request after a previous successful/terminal run, preserving all audit rows.
-- Do not replace the existing per-device RUNNING/POSTING/UNVERIFIED mutex.
CREATE UNIQUE INDEX settlement_actual_one_open_scope
  ON public."SettlementActualJob" ("company","year","period")
  WHERE "status" IN ('QUEUED','RUNNING','POSTING','UNVERIFIED');

-- Guard cron replay independently of manual runs and the once-per-day intent primary key.
CREATE UNIQUE INDEX settlement_actual_one_automatic_per_day
  ON public."SettlementActualJob" ("company","year","period","workDate")
  WHERE "source"='SCHEDULE';

ALTER TABLE public."SettlementActualJob"
  DROP CONSTRAINT "SettlementActualJob_company_year_period_workDate_key";

COMMIT;
