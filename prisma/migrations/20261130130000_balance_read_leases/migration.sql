-- Private, short-lived read leases. Never store raw transactions here.
CREATE TABLE public.balance_snapshot_read_leases (
 "id" UUID PRIMARY KEY, "snapshotId" UUID NOT NULL REFERENCES public.balance_snapshots("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX balance_snapshot_read_lease_idx ON public.balance_snapshot_read_leases("snapshotId","expiresAt");
ALTER TABLE public.balance_snapshot_read_leases ENABLE ROW LEVEL SECURITY;
