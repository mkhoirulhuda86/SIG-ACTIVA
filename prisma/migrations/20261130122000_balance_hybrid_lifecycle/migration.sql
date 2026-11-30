-- Draft only: lifecycle metadata, never raw transaction JSON.
ALTER TABLE public.balance_snapshots DROP CONSTRAINT balance_snapshots_state_check;
ALTER TABLE public.balance_snapshots ADD CONSTRAINT balance_snapshots_state_check CHECK (state IN ('STAGING','FINALIZING','READY','FAILED','CANCELLED'));
ALTER TABLE public.balance_snapshots ADD COLUMN "manifestHash" CHAR(64), ADD COLUMN "uniqueItems" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "finalizeToken" UUID, ADD COLUMN "finalizeUntil" TIMESTAMP(3), ADD COLUMN "purgePendingAt" TIMESTAMP(3);
ALTER TABLE public.balance_archive_parts ADD COLUMN "storedAt" TIMESTAMP(3);
-- Secondary database constraint prevents more than one active snapshot even outside the service lock.
CREATE UNIQUE INDEX balance_single_active_snapshot ON public.balance_snapshots ((1)) WHERE state IN ('STAGING','FINALIZING');
