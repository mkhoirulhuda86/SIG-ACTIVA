-- Only defines the daily queue. Register cron separately after the production runner is verified.
CREATE TABLE public."SettlementDailyIntent" (
  "workDate" date PRIMARY KEY,
  "fiscalYear" integer NOT NULL CHECK ("fiscalYear" BETWEEN 2000 AND 2099),
  "fiscalPeriod" integer NOT NULL CHECK ("fiscalPeriod" BETWEEN 1 AND 12),
  "scheduleRevision" integer NOT NULL,
  "createdBy" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'QUEUED' CHECK ("status" IN ('QUEUED','RUNNING','DONE','UNVERIFIED')),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "claimedAt" timestamptz
);
ALTER TABLE public."SettlementDailyIntent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."SettlementDailyIntent" FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.settlement_enqueue_daily(p_now timestamptz DEFAULT now())
RETURNS date
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog,public
AS $$
DECLARE
  plan public."SettlementScheduleControl"%ROWTYPE;
  local_time timestamp := p_now AT TIME ZONE 'Asia/Jakarta';
  work_day date := local_time::date;
  weekday integer := extract(isodow from local_time)::integer;
  m integer := (60 * extract(hour from local_time) + extract(minute from local_time))::integer;
  admitted date;
BEGIN
  SELECT * INTO plan FROM public."SettlementScheduleControl" WHERE id=true FOR UPDATE;
  IF NOT FOUND OR plan."paused" OR plan."updatedBy" IS NULL THEN RETURN NULL; END IF;
  IF weekday NOT BETWEEN 1 AND 5 OR (plan."daysMask" & (1 << (weekday - 1)))=0
      OR to_char(work_day,'YYYY-MM-DD') = ANY(plan."excludedDates")
      OR m < plan."minuteOfDay" OR m >= plan."minuteOfDay"+60 THEN RETURN NULL; END IF;
  INSERT INTO public."SettlementDailyIntent" ("workDate","fiscalYear","fiscalPeriod","scheduleRevision","createdBy")
  VALUES(work_day, extract(year from work_day)::integer, extract(month from work_day)::integer,plan.revision,plan."updatedBy")
  ON CONFLICT ("workDate") DO NOTHING RETURNING "workDate" INTO admitted;
  RETURN admitted;
END
$$;
REVOKE ALL ON FUNCTION public.settlement_enqueue_daily(timestamptz) FROM PUBLIC, anon, authenticated;

-- Pause and claim serialize on the same control row. Never interrupt a running request.
CREATE FUNCTION public.settlement_claim_daily()
RETURNS SETOF public."SettlementDailyIntent"
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog,public
AS $$
DECLARE
  plan public."SettlementScheduleControl"%ROWTYPE;
BEGIN
  SELECT * INTO plan FROM public."SettlementScheduleControl" WHERE id=true FOR UPDATE;
  IF NOT FOUND OR plan."paused" THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM public."SettlementDailyIntent" WHERE status IN ('RUNNING','UNVERIFIED')) THEN RETURN; END IF;
  -- Do not replay a saved automatic request on another day without review.
  UPDATE public."SettlementDailyIntent" SET status='UNVERIFIED'
  WHERE status='QUEUED' AND "workDate" < (now() AT TIME ZONE 'Asia/Jakarta')::date;
  IF FOUND THEN RETURN; END IF;
  RETURN QUERY UPDATE public."SettlementDailyIntent" AS j
    SET status='RUNNING', "claimedAt"=now()
    WHERE j."workDate"=(SELECT d."workDate" FROM public."SettlementDailyIntent" AS d
      WHERE d.status='QUEUED' AND d."workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date
      ORDER BY d."workDate" LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING j.*;
END
$$;
REVOKE ALL ON FUNCTION public.settlement_claim_daily() FROM PUBLIC, anon, authenticated;
