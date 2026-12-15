BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';

-- Preserve the history and automatic daily deduplication. Only work that is
-- in progress holds a device slot; only queued or running work holds a scope.
DROP INDEX public.settlement_actual_one_active;
CREATE UNIQUE INDEX settlement_actual_one_active
  ON public."SettlementActualJob" ("deviceId")
  WHERE status IN ('RUNNING','POSTING');

DROP INDEX public.settlement_actual_one_open_scope;
CREATE UNIQUE INDEX settlement_actual_one_open_scope
  ON public."SettlementActualJob" (company, year, period)
  WHERE status IN ('QUEUED','RUNNING','POSTING');

COMMIT;
