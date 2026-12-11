CREATE TABLE IF NOT EXISTS public.hpp_variance_explanations (
  "fiscalYear" integer NOT NULL CHECK ("fiscalYear" BETWEEN 2000 AND 2100),
  "materialCode" varchar(80) NOT NULL,
  "plant" varchar(40) NOT NULL,
  "fiscalPeriod" integer NOT NULL CHECK ("fiscalPeriod" BETWEEN 1 AND 12),
  "explanation" varchar(4000) NOT NULL CHECK (length(btrim("explanation")) > 0),
  "currentRevision" integer NOT NULL CHECK ("currentRevision" > 0),
  "previousRevision" integer CHECK ("previousRevision" > 0),
  "revision" integer NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "updatedBy" integer NOT NULL,
  "updatedAt" timestamp(3) NOT NULL,
  CONSTRAINT hpp_variance_explanations_pkey PRIMARY KEY ("fiscalYear", "materialCode", "plant", "fiscalPeriod")
);
ALTER TABLE public.hpp_variance_explanations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hpp_variance_explanations FROM PUBLIC;
-- Supabase API roles do not exist on standard PostgreSQL (including CI).
DO $hpp_roles$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.hpp_variance_explanations FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.hpp_variance_explanations FROM authenticated';
  END IF;
END $hpp_roles$;