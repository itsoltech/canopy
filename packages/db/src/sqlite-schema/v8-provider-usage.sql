CREATE TABLE provider_usage_v8 (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "provider" INTEGER NOT NULL CHECK ("provider" BETWEEN -2147483648 AND 2147483647),
  "profile_id" TEXT NOT NULL,
  "account_key" TEXT NOT NULL,
  "config_version" INTEGER NOT NULL,
  "snapshot" TEXT NOT NULL CHECK (json_valid("snapshot")),
  "observed_at" TEXT NOT NULL CHECK (canopy_timestamp("observed_at", 6)),
  CONSTRAINT provider_usage_account_key_check CHECK (length(account_key) = 64),
  CONSTRAINT provider_usage_provider_check CHECK (provider IN (1, 2, 3, 4)),
  CONSTRAINT provider_usage_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT provider_usage_pkey PRIMARY KEY (worker_id, provider, profile_id)
) STRICT;

INSERT INTO provider_usage_v8 (worker_id, provider, profile_id, account_key, config_version, snapshot, observed_at)
SELECT worker_id, provider, profile_id, account_key, config_version, snapshot, observed_at FROM provider_usage;

DROP TABLE provider_usage;
ALTER TABLE provider_usage_v8 RENAME TO provider_usage;
