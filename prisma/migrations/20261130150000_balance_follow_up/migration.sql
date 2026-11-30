-- Category-level follow-up notes; never a manual movement override.
CREATE TABLE public.balance_follow_up (
 category VARCHAR(250) PRIMARY KEY,
 pic VARCHAR(150) NOT NULL DEFAULT '',
 "reasonLo" VARCHAR(2000) NOT NULL DEFAULT '',
 "actionLo" VARCHAR(2000) NOT NULL DEFAULT '',
 "reasonAb" VARCHAR(2000) NOT NULL DEFAULT '',
 "actionAb" VARCHAR(2000) NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 1 CHECK (revision>0),
 "updatedBy" INTEGER NOT NULL,
 "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE public.balance_follow_up ENABLE ROW LEVEL SECURITY;
