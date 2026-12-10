CREATE TABLE desktop_updates (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "device_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("device_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "state" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("state")),
  "command" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("command")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT desktop_updates_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id) ON DELETE CASCADE,
  CONSTRAINT desktop_updates_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT desktop_updates_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT desktop_updates_pkey PRIMARY KEY (worker_id),
  CONSTRAINT desktop_updates_device_id_key UNIQUE (device_id)
) STRICT;

CREATE TABLE desktop_worker_migrations (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "device_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("device_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT desktop_worker_migrations_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id),
  CONSTRAINT desktop_worker_migrations_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT desktop_worker_migrations_pkey PRIMARY KEY (worker_id),
  CONSTRAINT desktop_worker_migrations_device_id_key UNIQUE (device_id)
) STRICT;

CREATE TABLE diagnostics_grants (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_computer_id" TEXT NOT NULL,
  "via_node_id" TEXT NOT NULL,
  CONSTRAINT diagnostics_grants_check CHECK (origin_computer_id <> via_node_id),
  CONSTRAINT diagnostics_grants_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_grants_owner_user_id_origin_computer_id_fkey FOREIGN KEY (owner_user_id, origin_computer_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_grants_owner_user_id_via_node_id_fkey FOREIGN KEY (owner_user_id, via_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_grants_pkey PRIMARY KEY (owner_user_id, origin_computer_id)
) STRICT;

CREATE TABLE diagnostics_investigations (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "request_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("request_id")),
  "request_hash" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT diagnostics_investigations_request_hash_check CHECK (request_hash REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT diagnostics_investigations_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_investigations_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_investigations_pkey PRIMARY KEY (owner_user_id, request_id)
) STRICT;

CREATE TABLE diagnostics_log_grants (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_computer_id" TEXT NOT NULL,
  "via_node_id" TEXT NOT NULL,
  CONSTRAINT diagnostics_log_grants_check CHECK (origin_computer_id <> via_node_id),
  CONSTRAINT diagnostics_log_grants_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_log_grants_owner_user_id_origin_computer_id_fkey FOREIGN KEY (owner_user_id, origin_computer_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_log_grants_owner_user_id_via_node_id_fkey FOREIGN KEY (owner_user_id, via_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_log_grants_pkey PRIMARY KEY (owner_user_id, origin_computer_id)
) STRICT;

CREATE TABLE diagnostics_peer_cache (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "computer_id" TEXT NOT NULL,
  "payload" BLOB NOT NULL,
  "received_at" TEXT NOT NULL CHECK (canopy_timestamp("received_at", 6)),
  "invalidated_at" TEXT CHECK ("invalidated_at" IS NULL OR canopy_timestamp("invalidated_at", 6)),
  CONSTRAINT diagnostics_peer_cache_payload_check CHECK (octet_length(payload) <= 16384),
  CONSTRAINT diagnostics_peer_cache_owner_user_id_computer_id_fkey FOREIGN KEY (owner_user_id, computer_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_peer_cache_pkey PRIMARY KEY (owner_user_id, computer_id)
) STRICT;

CREATE TABLE diagnostics_rollups (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "computer_id" TEXT NOT NULL,
  "resolution" INTEGER NOT NULL CHECK ("resolution" BETWEEN -2147483648 AND 2147483647),
  "bucket_start" TEXT NOT NULL CHECK (canopy_timestamp("bucket_start", 6)),
  "payload" BLOB NOT NULL,
  "compacted" INTEGER NOT NULL DEFAULT false CHECK ("compacted" IN (0, 1)),
  CONSTRAINT diagnostics_rollups_bucket_start_check CHECK (bucket_start IN ('-infinity','infinity') OR substr(bucket_start,18) = '00.000000Z'),
  CONSTRAINT diagnostics_rollups_check CHECK (resolution = 60 OR bucket_start IN ('-infinity','infinity') OR substr(bucket_start,15) = '00:00.000000Z'),
  CONSTRAINT diagnostics_rollups_payload_check CHECK (octet_length(payload) <= 65536),
  CONSTRAINT diagnostics_rollups_resolution_check CHECK (resolution IN (60, 3600)),
  CONSTRAINT diagnostics_rollups_owner_user_id_computer_id_fkey FOREIGN KEY (owner_user_id, computer_id) REFERENCES diagnostics_state(owner_user_id, computer_id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_rollups_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_rollups_pkey PRIMARY KEY (owner_user_id, computer_id, resolution, bucket_start)
) STRICT;

CREATE TABLE diagnostics_state (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "computer_id" TEXT NOT NULL,
  "payload" BLOB NOT NULL,
  "persisted_through" TEXT CHECK ("persisted_through" IS NULL OR canopy_timestamp("persisted_through", 6)),
  CONSTRAINT diagnostics_state_payload_check CHECK (octet_length(payload) <= 65536),
  CONSTRAINT diagnostics_state_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT diagnostics_state_pkey PRIMARY KEY (owner_user_id, computer_id)
) STRICT;

CREATE TABLE enrollment_tokens (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "token_hash" TEXT NOT NULL,
  "created_by" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("created_by")),
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "used_at" TEXT CHECK ("used_at" IS NULL OR canopy_timestamp("used_at", 6)),
  "worker_id" TEXT COLLATE NOCASE CHECK ("worker_id" IS NULL OR canopy_uuid("worker_id")),
  CONSTRAINT enrollment_tokens_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT enrollment_tokens_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT enrollment_tokens_pkey PRIMARY KEY (id),
  CONSTRAINT enrollment_tokens_token_hash_key UNIQUE (token_hash)
) STRICT;

CREATE TABLE gateway_consolidation_ids (
  "operation_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("operation_id")),
  "kind" TEXT NOT NULL,
  "source_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("source_id")),
  "target_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("target_id")),
  CONSTRAINT gateway_consolidation_ids_kind_check CHECK (kind IN ('project', 'workspace', 'worker', 'thread', 'bot', 'schedule', 'attachment', 'agent', 'connector', 'secret')),
  CONSTRAINT gateway_consolidation_ids_operation_id_fkey FOREIGN KEY (operation_id) REFERENCES gateway_consolidation_receipts(operation_id),
  CONSTRAINT gateway_consolidation_ids_pkey PRIMARY KEY (operation_id, kind, source_id)
) STRICT;

CREATE TABLE gateway_consolidation_receipts (
  "operation_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("operation_id")),
  "source_node_id" TEXT NOT NULL,
  "source_owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("source_owner_user_id")),
  "target_owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("target_owner_user_id")),
  "archive_sha256" TEXT NOT NULL,
  "review_digest" TEXT NOT NULL,
  "approval_digest" TEXT NOT NULL,
  "counts" TEXT NOT NULL CHECK (json_valid("counts")),
  "applied_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("applied_at", 6)),
  CONSTRAINT gateway_consolidation_receipts_approval_digest_check CHECK (approval_digest REGEXP '^[a-f0-9]{64}$'),
  CONSTRAINT gateway_consolidation_receipts_archive_sha256_check CHECK (archive_sha256 REGEXP '^[a-f0-9]{64}$'),
  CONSTRAINT gateway_consolidation_receipts_review_digest_check CHECK (review_digest REGEXP '^[a-f0-9]{64}$'),
  CONSTRAINT gateway_consolidation_receipts_source_node_id_check CHECK (source_node_id REGEXP '^[a-f0-9]{64}$'),
  CONSTRAINT gateway_consolidation_receipts_target_owner_user_id_fkey FOREIGN KEY (target_owner_user_id) REFERENCES users(id),
  CONSTRAINT gateway_consolidation_receipts_pkey PRIMARY KEY (operation_id),
  CONSTRAINT gateway_consolidation_receipts_source_node_id_key UNIQUE (source_node_id)
) STRICT;

CREATE TABLE gateway_onboarding (
  "singleton" INTEGER NOT NULL DEFAULT true CHECK ("singleton" IN (0, 1)),
  "first_version" TEXT,
  CONSTRAINT gateway_onboarding_singleton_check CHECK (singleton),
  CONSTRAINT gateway_onboarding_pkey PRIMARY KEY (singleton)
) STRICT, WITHOUT ROWID;

CREATE TABLE gateway_relocation_fence (
  "singleton" INTEGER NOT NULL DEFAULT true CHECK ("singleton" IN (0, 1)),
  "operation_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("operation_id")),
  "state" TEXT NOT NULL,
  CONSTRAINT gateway_relocation_fence_singleton_check CHECK (singleton),
  CONSTRAINT gateway_relocation_fence_state_check CHECK (state IN ('draining', 'drained', 'committed')),
  CONSTRAINT gateway_relocation_fence_pkey PRIMARY KEY (singleton)
) STRICT, WITHOUT ROWID;

CREATE TABLE gateway_relocation_receipts (
  "run_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("run_id")),
  "archive_sha256" TEXT NOT NULL,
  "restored_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("restored_at", 6)),
  CONSTRAINT gateway_relocation_receipts_archive_sha256_check CHECK (archive_sha256 REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT gateway_relocation_receipts_pkey PRIMARY KEY (run_id)
) STRICT;

CREATE TABLE goal_provider_usage (
  "goal_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("goal_id")),
  "provider" TEXT NOT NULL,
  "profile_id" TEXT NOT NULL,
  "session_id" TEXT NOT NULL,
  "native_budget" INTEGER,
  "control_id" TEXT COLLATE NOCASE CHECK ("control_id" IS NULL OR canopy_uuid("control_id")),
  "tokens_used" INTEGER NOT NULL DEFAULT 0,
  "time_used_seconds" INTEGER NOT NULL DEFAULT 0 CHECK ("time_used_seconds" BETWEEN -2147483648 AND 2147483647),
  "iterations" INTEGER NOT NULL DEFAULT 0 CHECK ("iterations" BETWEEN -2147483648 AND 2147483647),
  "binding_id" TEXT NOT NULL,
  CONSTRAINT goal_provider_usage_goal_id_fkey FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE CASCADE,
  CONSTRAINT goal_provider_usage_pkey PRIMARY KEY (goal_id, binding_id)
) STRICT;

CREATE TABLE goals (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "objective" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "token_budget" INTEGER,
  "tokens_used" INTEGER NOT NULL DEFAULT 0,
  "time_used_seconds" INTEGER NOT NULL DEFAULT 0 CHECK ("time_used_seconds" BETWEEN -2147483648 AND 2147483647),
  "turns_used" INTEGER NOT NULL DEFAULT 0 CHECK ("turns_used" BETWEEN -2147483648 AND 2147483647),
  "last_reason" TEXT,
  "native_state" TEXT CHECK ("native_state" IS NULL OR json_valid("native_state")),
  "created_by" TEXT NOT NULL,
  "created_by_user_id" TEXT COLLATE NOCASE CHECK ("created_by_user_id" IS NULL OR canopy_uuid("created_by_user_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "finished_at" TEXT CHECK ("finished_at" IS NULL OR canopy_timestamp("finished_at", 6)),
  "native_status" TEXT,
  "error" TEXT,
  "error_at" TEXT CHECK ("error_at" IS NULL OR canopy_timestamp("error_at", 6)),
  "resume_after_module_enable" INTEGER NOT NULL DEFAULT false CHECK ("resume_after_module_enable" IN (0, 1)),
  "provider_resume_switch_id" TEXT COLLATE NOCASE CHECK ("provider_resume_switch_id" IS NULL OR canopy_uuid("provider_resume_switch_id")),
  CONSTRAINT goals_creator CHECK (created_by = 'user' AND created_by_user_id IS NOT NULL OR created_by = 'provider' AND created_by_user_id IS NULL),
  CONSTRAINT goals_error_time CHECK ((error IS NULL) = (error_at IS NULL)),
  CONSTRAINT goals_finished CHECK ((status IN ('achieved', 'cancelled')) = (finished_at IS NOT NULL)),
  CONSTRAINT goals_status_check CHECK (status IN ('active', 'paused', 'blocked', 'budget_limited', 'usage_limited', 'achieved', 'cancelled')),
  CONSTRAINT goals_time_used_seconds_check CHECK (time_used_seconds >= 0),
  CONSTRAINT goals_token_budget_check CHECK (token_budget > 0),
  CONSTRAINT goals_tokens_used_check CHECK (tokens_used >= 0),
  CONSTRAINT goals_turns_used_check CHECK (turns_used >= 0),
  CONSTRAINT goals_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES users(id),
  CONSTRAINT goals_provider_resume_switch_id_fkey FOREIGN KEY (provider_resume_switch_id) REFERENCES thread_provider_switches(id) ON DELETE SET NULL,
  CONSTRAINT goals_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT goals_pkey PRIMARY KEY (id)
) STRICT;
