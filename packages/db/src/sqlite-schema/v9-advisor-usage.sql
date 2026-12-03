CREATE TABLE usage_buckets_v9 (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "bucket_start" TEXT NOT NULL CHECK (canopy_timestamp("bucket_start", 6)),
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "requested_service_tier" TEXT NOT NULL DEFAULT '',
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "cached_input_tokens" INTEGER NOT NULL DEFAULT 0,
  "cache_write_input_tokens" INTEGER NOT NULL DEFAULT 0,
  "reasoning_output_tokens" INTEGER NOT NULL DEFAULT 0,
  "reported_cost_usd" REAL NOT NULL DEFAULT 0,
  "reports" INTEGER NOT NULL DEFAULT 0,
  "unknown_cost_reports" INTEGER NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL,
  "estimated_cost_usd" REAL NOT NULL DEFAULT 0,
  "unknown_estimated_cost_reports" INTEGER NOT NULL DEFAULT 0,
  "effective_cost_usd" REAL NOT NULL DEFAULT 0,
  "unknown_effective_cost_reports" INTEGER NOT NULL DEFAULT 0,
  "effective_reported_cost_reports" INTEGER NOT NULL DEFAULT 0,
  "effective_estimated_cost_reports" INTEGER NOT NULL DEFAULT 0,
  "activity_key" TEXT NOT NULL DEFAULT 'unattributed',
  "bot_name" TEXT NOT NULL DEFAULT '',
  "worker_key" TEXT NOT NULL DEFAULT '',
  "worker_name" TEXT NOT NULL DEFAULT '',
  CONSTRAINT usage_buckets_activity_key_check CHECK ((activity_key IN ('thread', 'advisor', 'generation', 'unattributed')) OR activity_key REGEXP '^bot:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  CONSTRAINT usage_buckets_worker_key_check CHECK (worker_key='' OR canopy_uuid(worker_key)),
  CONSTRAINT usage_buckets_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT usage_buckets_pkey PRIMARY KEY (owner_user_id, bucket_start, provider, model, requested_service_tier, activity_key, worker_key)
) STRICT;

INSERT INTO usage_buckets_v9 SELECT * FROM usage_buckets;

DROP VIEW usage_activity_buckets;
DROP TABLE usage_buckets;
ALTER TABLE usage_buckets_v9 RENAME TO usage_buckets;
CREATE INDEX usage_buckets_changes ON usage_buckets (owner_user_id, revision);
