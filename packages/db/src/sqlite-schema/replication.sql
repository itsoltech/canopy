CREATE TABLE thread_mirror_recent_ranges (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("epoch")),
  "seq" INTEGER NOT NULL,
  "payload" BLOB NOT NULL,
  CONSTRAINT thread_mirror_recent_ranges_seq_check CHECK (seq > 0),
  CONSTRAINT thread_mirror_recent_ranges_owner_user_id_origin_node_id_t_fkey FOREIGN KEY (owner_user_id, origin_node_id, thread_id) REFERENCES thread_range_state(owner_user_id, origin_node_id, thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_mirror_recent_ranges_pkey PRIMARY KEY (owner_user_id, origin_node_id, thread_id, epoch, seq)
) STRICT;

CREATE TABLE thread_range_entities (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("epoch")),
  "entity_key" TEXT NOT NULL,
  "seq" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "turn_id" TEXT NOT NULL DEFAULT '',
  "ordinal" INTEGER NOT NULL DEFAULT 0,
  "state" TEXT NOT NULL DEFAULT '',
  "payload" BLOB NOT NULL,
  CONSTRAINT thread_range_entities_owner_user_id_origin_node_id_thread__fkey FOREIGN KEY (owner_user_id, origin_node_id, thread_id) REFERENCES thread_range_state(owner_user_id, origin_node_id, thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_range_entities_pkey PRIMARY KEY (owner_user_id, origin_node_id, thread_id, epoch, entity_key)
) STRICT;

CREATE TABLE thread_range_failures (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "reason" TEXT NOT NULL,
  "code" INTEGER NOT NULL CHECK ("code" BETWEEN -2147483648 AND 2147483647),
  "retryable" INTEGER NOT NULL CHECK ("retryable" IN (0, 1)),
  "failed_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("failed_at", 6)),
  "frame_bytes" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT thread_range_failures_frame_bytes_check CHECK (frame_bytes >= 0 AND frame_bytes <= 4294967295),
  CONSTRAINT thread_range_failures_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_mirror_state(owner_user_id, origin_node_id) ON DELETE CASCADE,
  CONSTRAINT thread_range_failures_pkey PRIMARY KEY (owner_user_id, origin_node_id, thread_id)
) STRICT;

CREATE TABLE thread_range_state (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("epoch")),
  "visible_epoch" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("visible_epoch")),
  "applied_seq" INTEGER NOT NULL DEFAULT 0,
  "head_seq" INTEGER NOT NULL DEFAULT 0,
  "visible_applied_seq" INTEGER NOT NULL DEFAULT 0,
  "subscription_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("subscription_id")),
  "last_synced_at" TEXT CHECK ("last_synced_at" IS NULL OR canopy_timestamp("last_synced_at", 6)),
  CONSTRAINT thread_range_state_applied_seq_check CHECK (applied_seq >= 0),
  CONSTRAINT thread_range_state_check CHECK (head_seq >= applied_seq),
  CONSTRAINT thread_range_state_visible_applied_seq_check CHECK (visible_applied_seq >= 0),
  CONSTRAINT thread_range_state_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_mirror_state(owner_user_id, origin_node_id) ON DELETE CASCADE,
  CONSTRAINT thread_range_state_pkey PRIMARY KEY (owner_user_id, origin_node_id, thread_id)
) STRICT;

CREATE TABLE thread_replication_clock (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("epoch")),
  "head_seq" INTEGER NOT NULL DEFAULT 0,
  "change_version" INTEGER NOT NULL DEFAULT 0,
  "legacy_ready" INTEGER NOT NULL DEFAULT false CHECK ("legacy_ready" IN (0, 1)),
  "checkpoint_seq" INTEGER NOT NULL DEFAULT 0,
  "replay_floor_seq" INTEGER NOT NULL DEFAULT 0,
  "retention_checked_at" TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000000Z' CHECK (canopy_timestamp("retention_checked_at", 6)),
  CONSTRAINT thread_replication_clock_check CHECK (replay_floor_seq >= 0),
  CONSTRAINT thread_replication_clock_head_seq_check CHECK (head_seq >= 0),
  CONSTRAINT thread_replication_clock_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT thread_replication_clock_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES thread_replication_sources(thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_replication_clock_pkey PRIMARY KEY (thread_id)
) STRICT;

CREATE TABLE thread_replication_content (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "sha256" TEXT NOT NULL,
  "data" BLOB NOT NULL,
  "last_referenced_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("last_referenced_at", 6)),
  CONSTRAINT thread_replication_content_sha256_check CHECK (sha256 REGEXP '^[a-f0-9]{64}$'),
  CONSTRAINT thread_replication_content_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES thread_replication_clock(thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_replication_content_pkey PRIMARY KEY (thread_id, sha256)
) STRICT;

CREATE TABLE thread_replication_content_leases (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "sha256" TEXT NOT NULL,
  "generation" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("generation")),
  "lease_until" TEXT NOT NULL CHECK (canopy_timestamp("lease_until", 6)),
  CONSTRAINT thread_replication_content_leases_thread_id_generation_fkey FOREIGN KEY (thread_id, generation) REFERENCES thread_replication_snapshot_generations(thread_id, generation) ON DELETE CASCADE,
  CONSTRAINT thread_replication_content_leases_thread_id_sha256_fkey FOREIGN KEY (thread_id, sha256) REFERENCES thread_replication_content(thread_id, sha256) ON DELETE CASCADE,
  CONSTRAINT thread_replication_content_leases_pkey PRIMARY KEY (thread_id, sha256, generation)
) STRICT;

CREATE TABLE thread_replication_entity_content (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "entity_key" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "seq" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT thread_replication_entity_content_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES thread_replication_clock(thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_replication_entity_content_thread_id_sha256_fkey FOREIGN KEY (thread_id, sha256) REFERENCES thread_replication_content(thread_id, sha256) ON DELETE CASCADE,
  CONSTRAINT thread_replication_entity_content_pkey PRIMARY KEY (thread_id, entity_key)
) STRICT;

CREATE TABLE thread_replication_journal (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("epoch")),
  "seq" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "payload" BLOB,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "content_sha256" TEXT,
  "content_invalid" INTEGER NOT NULL DEFAULT false CHECK ("content_invalid" IN (0, 1)),
  "content_indexed" INTEGER NOT NULL DEFAULT false CHECK ("content_indexed" IN (0, 1)),
  CONSTRAINT thread_replication_journal_seq_check CHECK (seq > 0),
  CONSTRAINT thread_replication_journal_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES thread_replication_clock(thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_replication_journal_pkey PRIMARY KEY (thread_id, epoch, seq)
) STRICT;

CREATE TABLE thread_replication_seed_entities (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "kind" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "payload" BLOB NOT NULL,
  "turn_id" TEXT NOT NULL DEFAULT '',
  "position" INTEGER NOT NULL DEFAULT 0,
  "content_sha256" TEXT,
  "content_invalid" INTEGER NOT NULL DEFAULT false CHECK ("content_invalid" IN (0, 1)),
  "content_indexed" INTEGER NOT NULL DEFAULT false CHECK ("content_indexed" IN (0, 1)),
  CONSTRAINT thread_replication_seed_entities_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES thread_replication_clock(thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_replication_seed_entities_pkey PRIMARY KEY (thread_id, kind, entity_id)
) STRICT;

CREATE TABLE thread_replication_snapshot_generations (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "generation" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("generation")),
  "epoch" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("epoch")),
  "head_seq" INTEGER NOT NULL,
  "applied_seq" INTEGER NOT NULL DEFAULT 0,
  "kind" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "lease_until" TEXT NOT NULL CHECK (canopy_timestamp("lease_until", 6)),
  CONSTRAINT thread_replication_snapshot_generations_check CHECK (applied_seq >= 0 AND applied_seq <= head_seq),
  CONSTRAINT thread_replication_snapshot_generations_head_seq_check CHECK (head_seq >= 0),
  CONSTRAINT thread_replication_snapshot_generations_kind_check CHECK (kind IN ('range', 'snapshot')),
  CONSTRAINT thread_replication_snapshot_generations_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES thread_replication_clock(thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_replication_snapshot_generations_pkey PRIMARY KEY (thread_id, generation)
) STRICT;

CREATE TABLE thread_replication_sources (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  CONSTRAINT thread_replication_sources_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_replication_sources_pkey PRIMARY KEY (thread_id)
) STRICT;
