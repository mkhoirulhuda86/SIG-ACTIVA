BEGIN;
CREATE TABLE public."SettlementHistoryPreference" (
  "userId" integer PRIMARY KEY REFERENCES public.users ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "hiddenBefore" timestamptz(6)
);
ALTER TABLE public."SettlementHistoryPreference" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."SettlementHistoryPreference" FROM PUBLIC, anon, authenticated;
COMMIT;
