-- A publisher transport, not an API for arbitrary users or storage URLs.
CREATE TABLE desktop_ota.publisher_candidate (
 release_id uuid PRIMARY KEY,
 channel text NOT NULL CHECK(channel='production'),
 signer text NOT NULL,
 manifest bytea NOT NULL CHECK(octet_length(manifest) BETWEEN 1 AND 65536),
 signature bytea NOT NULL CHECK(octet_length(signature) BETWEEN 256 AND 1024),
 manifest_sha text NOT NULL CHECK(manifest_sha ~ '^[0-9a-f]{64}$'),
 package_sha text NOT NULL CHECK(package_sha ~ '^[0-9a-f]{64}$'),
 package_bytes integer NOT NULL CHECK(package_bytes BETWEEN 1 AND 8388608),
 seq integer NOT NULL UNIQUE CHECK(seq>0),
 version text NOT NULL UNIQUE,
 source_commit text NOT NULL CHECK(source_commit ~ '^[0-9a-f]{40}$'),
 not_before timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at>not_before),
 revoked_at timestamptz,
 UNIQUE(source_commit),
 UNIQUE(package_sha)
);
CREATE TABLE desktop_ota.publisher_candidate_ready (
 release_id uuid NOT NULL REFERENCES desktop_ota.publisher_candidate(release_id) ON DELETE CASCADE,
 device_id text NOT NULL,
 baseline_package_sha text NOT NULL CHECK(baseline_package_sha ~ '^[0-9a-f]{64}$'),
 prepared_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(release_id,device_id,baseline_package_sha)
);
ALTER TABLE desktop_ota.publisher_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE desktop_ota.publisher_candidate_ready ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON desktop_ota.publisher_candidate,desktop_ota.publisher_candidate_ready FROM PUBLIC, anon, authenticated, service_role;
-- Provision a separate write-only publisher only through a reviewed deployment.
