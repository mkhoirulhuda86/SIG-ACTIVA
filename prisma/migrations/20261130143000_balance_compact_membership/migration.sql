-- Exact presence-only index, no raw transactions/JSON. Server-only; retained with monthly raw.
CREATE TABLE public.balance_snapshot_key_parts (
 "snapshotId" UUID NOT NULL REFERENCES public.balance_snapshots(id) ON DELETE CASCADE ON UPDATE CASCADE,
 "partNo" INTEGER NOT NULL CHECK ("partNo">=0 AND "partNo"<1200),
 "companyCode" VARCHAR(20) NOT NULL,
 "keyCount" INTEGER NOT NULL CHECK ("keyCount">0 AND "keyCount"<=12000),
 "plainBytes" INTEGER NOT NULL CHECK ("plainBytes">0 AND "plainBytes"<=4194304),
 "compressedBytes" INTEGER NOT NULL CHECK ("compressedBytes">0 AND "compressedBytes"<=3145728),
 "sha256" CHAR(64) NOT NULL,
 payload BYTEA NOT NULL CHECK (octet_length(payload)="compressedBytes"),
 PRIMARY KEY ("snapshotId","partNo")
);
CREATE INDEX balance_snapshot_key_company_idx ON public.balance_snapshot_key_parts("snapshotId","companyCode");
ALTER TABLE public.balance_snapshot_key_parts ENABLE ROW LEVEL SECURITY;
