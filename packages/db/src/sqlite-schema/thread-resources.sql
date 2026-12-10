CREATE TABLE thread_blobs (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "sha256" TEXT NOT NULL,
  "verified" INTEGER NOT NULL DEFAULT false CHECK ("verified" IN (0, 1)),
  "claimed_by_event" INTEGER NOT NULL DEFAULT false CHECK ("claimed_by_event" IN (0, 1)),
  "retained_history" INTEGER NOT NULL DEFAULT false CHECK ("retained_history" IN (0, 1)),
  "unverified_until" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+30 days')) CHECK (canopy_timestamp("unverified_until", 6)),
  CONSTRAINT thread_blobs_sha256_check CHECK (sha256 REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT thread_blobs_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT thread_blobs_pkey PRIMARY KEY (thread_id, sha256)
) STRICT;

CREATE TABLE thread_events (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "seq" INTEGER NOT NULL,
  "event_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("event_id")),
  "origin" TEXT NOT NULL,
  "turn_id" TEXT COLLATE NOCASE CHECK ("turn_id" IS NULL OR canopy_uuid("turn_id")),
  "kind" TEXT NOT NULL,
  "item_id" TEXT,
  "payload" TEXT NOT NULL CHECK (json_valid("payload")),
  "raw" TEXT CHECK ("raw" IS NULL OR json_valid("raw")),
  "occurred_at" TEXT NOT NULL CHECK (canopy_timestamp("occurred_at", 6)),
  "recorded_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("recorded_at", 6)),
  "raw_payload_refs" TEXT CHECK ("raw_payload_refs" IS NULL OR json_valid("raw_payload_refs")),
  CONSTRAINT thread_events_item_id CHECK ((kind GLOB 'item_*') = (item_id IS NOT NULL)),
  CONSTRAINT thread_events_origin_check CHECK (origin IN ('worker', 'gateway')),
  CONSTRAINT thread_events_seq_check CHECK (seq > 0),
  CONSTRAINT thread_events_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT thread_events_turn_id_thread_id_fkey FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT thread_events_pkey PRIMARY KEY (thread_id, seq),
  CONSTRAINT thread_events_thread_id_event_id_key UNIQUE (thread_id, event_id)
) STRICT;

CREATE TABLE thread_image_publications (
  "call_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("call_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "request_hash" TEXT NOT NULL,
  "lease_token" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("lease_token")),
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "state" TEXT NOT NULL,
  "image_count" INTEGER NOT NULL CHECK ("image_count" BETWEEN -2147483648 AND 2147483647),
  "size_bytes" INTEGER NOT NULL,
  CONSTRAINT thread_image_publications_image_count_check CHECK (image_count >= 1 AND image_count <= 10),
  CONSTRAINT thread_image_publications_size_bytes_check CHECK (size_bytes > 0 AND size_bytes <= 52428800),
  CONSTRAINT thread_image_publications_state_check CHECK (state IN ('reserved', 'committed')),
  CONSTRAINT thread_image_publications_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_image_publications_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES turns(id) ON DELETE CASCADE,
  CONSTRAINT thread_image_publications_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT thread_image_publications_pkey PRIMARY KEY (call_id)
) STRICT;

CREATE TABLE thread_imports (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "item_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("item_id")),
  "agent_cli" TEXT NOT NULL,
  "native_id" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "source_cli_version" TEXT NOT NULL DEFAULT '',
  "imported_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("imported_at", 6)),
  "source_agent" TEXT,
  "source_branch" TEXT,
  CONSTRAINT thread_imports_agent_cli_check CHECK ((agent_cli IN ('claude', 'codex', 'grok')) OR (agent_cli IN ('pi', 'oh-my-pi', 'antigravity', 't3')) AND mode = 'history'),
  CONSTRAINT thread_imports_mode_check CHECK (mode IN ('native', 'history')),
  CONSTRAINT thread_imports_item_id_fkey FOREIGN KEY (item_id) REFERENCES import_items(id),
  CONSTRAINT thread_imports_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT thread_imports_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT thread_imports_pkey PRIMARY KEY (thread_id),
  CONSTRAINT thread_imports_thread_id_agent_cli_key UNIQUE (thread_id, agent_cli)
) STRICT;

CREATE TABLE thread_items (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "item_id" TEXT NOT NULL,
  "turn_id" TEXT COLLATE NOCASE CHECK ("turn_id" IS NULL OR canopy_uuid("turn_id")),
  "parent_item_id" TEXT,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "content" TEXT NOT NULL CHECK (json_valid("content")),
  "first_seq" INTEGER NOT NULL,
  "last_seq" INTEGER NOT NULL,
  CONSTRAINT thread_items_seq_order CHECK (last_seq >= first_seq),
  CONSTRAINT thread_items_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT thread_items_turn_id_thread_id_fkey FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT thread_items_pkey PRIMARY KEY (thread_id, item_id)
) STRICT;

CREATE TABLE thread_message_receipts (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "client_request_id" TEXT NOT NULL,
  "response" BLOB NOT NULL,
  CONSTRAINT thread_message_receipts_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_message_receipts_pkey PRIMARY KEY (thread_id, client_request_id)
) STRICT;

CREATE TABLE thread_provider_switches (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "command_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("command_id")),
  "source_provider" TEXT NOT NULL,
  "source_profile_id" TEXT,
  "source_session_id" TEXT NOT NULL,
  "target_provider" TEXT NOT NULL,
  "target_profile_id" TEXT,
  "target_session_id" TEXT,
  "through_seq" INTEGER NOT NULL,
  "native" INTEGER NOT NULL DEFAULT false CHECK ("native" IN (0, 1)),
  "context_after_seq" INTEGER NOT NULL DEFAULT 0,
  "context_turn_id" TEXT COLLATE NOCASE CHECK ("context_turn_id" IS NULL OR canopy_uuid("context_turn_id")),
  "context_delivered" INTEGER NOT NULL DEFAULT false CHECK ("context_delivered" IN (0, 1)),
  "state" TEXT NOT NULL DEFAULT 'preparing',
  "error" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT thread_provider_switches_check CHECK (context_after_seq >= 0 AND context_after_seq <= through_seq),
  CONSTRAINT thread_provider_switches_check1 CHECK (state <> 'completed' OR NULLIF(target_session_id, '') IS NOT NULL),
  CONSTRAINT thread_provider_switches_state_check CHECK (state IN ('preparing', 'completed', 'failed')),
  CONSTRAINT thread_provider_switches_through_seq_check CHECK (through_seq >= 0),
  CONSTRAINT thread_provider_switches_context_turn_id_thread_id_fkey FOREIGN KEY (context_turn_id, thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT thread_provider_switches_id_thread_id_fkey FOREIGN KEY (id, thread_id) REFERENCES turns(id, thread_id) ON DELETE CASCADE,
  CONSTRAINT thread_provider_switches_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_provider_switches_pkey PRIMARY KEY (id),
  CONSTRAINT thread_provider_switches_command_id_key UNIQUE (command_id)
) STRICT;

CREATE TABLE thread_publication_failures (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "signature" TEXT NOT NULL,
  "payload" BLOB NOT NULL,
  "attempts" INTEGER NOT NULL CHECK ("attempts" BETWEEN -2147483648 AND 2147483647),
  "retry_at" INTEGER,
  "failed_at" INTEGER NOT NULL,
  CONSTRAINT thread_publication_failures_attempts_check CHECK (attempts > 0),
  CONSTRAINT thread_publication_failures_failed_at_check CHECK (failed_at >= 0),
  CONSTRAINT thread_publication_failures_payload_check CHECK (octet_length(payload) <= 512),
  CONSTRAINT thread_publication_failures_retry_at_check CHECK (retry_at >= 0),
  CONSTRAINT thread_publication_failures_signature_check CHECK (length(signature) <= 128),
  CONSTRAINT thread_publication_failures_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_publication_failures_pkey PRIMARY KEY (thread_id)
) STRICT;

CREATE TABLE thread_pull_requests (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "pull_request_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("pull_request_id")),
  "source" TEXT NOT NULL,
  "evidence" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "last_seen_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("last_seen_at", 6)),
  "unlinked_at" TEXT CHECK ("unlinked_at" IS NULL OR canopy_timestamp("unlinked_at", 6)),
  "head_repository_id" TEXT NOT NULL DEFAULT '',
  "head_ref" TEXT NOT NULL DEFAULT '',
  "head_oid" TEXT NOT NULL DEFAULT '',
  "context_id" INTEGER,
  "projected_summary_hash" BLOB,
  CONSTRAINT thread_pull_requests_source_check CHECK (source IN ('manual', 'auto')),
  CONSTRAINT thread_pull_requests_context_id_fkey FOREIGN KEY (context_id) REFERENCES github_git_contexts(id) ON DELETE SET NULL,
  CONSTRAINT thread_pull_requests_owner_user_id_pull_request_id_fkey FOREIGN KEY (owner_user_id, pull_request_id) REFERENCES github_pull_requests(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT thread_pull_requests_owner_user_id_thread_id_fkey FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT thread_pull_requests_pkey PRIMARY KEY (owner_user_id, thread_id, pull_request_id)
) STRICT;

CREATE TABLE thread_reads (
  "user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("user_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "seen_seq" INTEGER NOT NULL DEFAULT 0,
  "seen_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("seen_at", 6)),
  "marked_unread" INTEGER NOT NULL DEFAULT false CHECK ("marked_unread" IN (0, 1)),
  CONSTRAINT thread_reads_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT thread_reads_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT thread_reads_pkey PRIMARY KEY (user_id, thread_id)
) STRICT;

CREATE TABLE thread_rewind_turns (
  "rewind_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("rewind_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  CONSTRAINT thread_rewind_turns_rewind_id_fkey FOREIGN KEY (rewind_id) REFERENCES thread_rewinds(id) ON DELETE CASCADE,
  CONSTRAINT thread_rewind_turns_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES turns(id) ON DELETE CASCADE,
  CONSTRAINT thread_rewind_turns_pkey PRIMARY KEY (rewind_id, turn_id)
) STRICT;

CREATE TABLE thread_rewinds (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "client_request_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "source_provider_thread_id" TEXT NOT NULL,
  "replacement_provider_thread_id" TEXT,
  "command_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("command_id")),
  "restore_files" INTEGER NOT NULL DEFAULT false CHECK ("restore_files" IN (0, 1)),
  "draft" TEXT CHECK ("draft" IS NULL OR json_valid("draft")),
  "error" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "completed_at" TEXT CHECK ("completed_at" IS NULL OR canopy_timestamp("completed_at", 6)),
  "completed_seq" INTEGER,
  "restored_seq" INTEGER,
  "source_binding" TEXT CHECK ("source_binding" IS NULL OR json_valid("source_binding")),
  "replacement_binding" TEXT CHECK ("replacement_binding" IS NULL OR json_valid("replacement_binding")),
  CONSTRAINT thread_rewinds_status_check CHECK (status IN ('pending', 'completed', 'failed', 'restoring', 'restored')),
  CONSTRAINT thread_rewinds_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT thread_rewinds_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_rewinds_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES turns(id),
  CONSTRAINT thread_rewinds_pkey PRIMARY KEY (id),
  CONSTRAINT thread_rewinds_thread_id_client_request_id_key UNIQUE (thread_id, client_request_id)
) STRICT;

CREATE TABLE thread_secrets (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "call_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("call_id")),
  "label" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "placeholder" TEXT NOT NULL DEFAULT '',
  "name" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "ciphertext" BLOB,
  "key_id" TEXT,
  "expires_at" TEXT CHECK ("expires_at" IS NULL OR canopy_timestamp("expires_at", 6)),
  "revision" INTEGER NOT NULL DEFAULT 0 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "applied_revision" INTEGER NOT NULL DEFAULT 0 CHECK ("applied_revision" BETWEEN -2147483648 AND 2147483647),
  "file_path" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT thread_secrets_check CHECK ((status = 'saved') = (ciphertext IS NOT NULL)),
  CONSTRAINT thread_secrets_check1 CHECK (status <> 'saved' OR expires_at IS NOT NULL AND key_id IS NOT NULL),
  CONSTRAINT thread_secrets_status_check CHECK (status IN ('pending', 'saved', 'declined', 'revoked', 'expired')),
  CONSTRAINT thread_secrets_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_secrets_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES turns(id),
  CONSTRAINT thread_secrets_pkey PRIMARY KEY (id),
  CONSTRAINT thread_secrets_call_id_key UNIQUE (call_id)
) STRICT;

CREATE TABLE thread_transcript_compaction (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "scanned_seq" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT thread_transcript_compaction_scanned_seq_check CHECK (scanned_seq >= 0),
  CONSTRAINT thread_transcript_compaction_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_transcript_compaction_pkey PRIMARY KEY (thread_id)
) STRICT;

CREATE TABLE thread_transfers (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "family" TEXT NOT NULL CHECK (canopy_valid_array("family", 'uuid')),
  "source_worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("source_worker_id")),
  "target_worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("target_worker_id")),
  "source_workspace_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("source_workspace_id")),
  "target_workspace_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("target_workspace_id")),
  "source_cwd" TEXT NOT NULL,
  "source_worktree_id" TEXT COLLATE NOCASE CHECK ("source_worktree_id" IS NULL OR canopy_uuid("source_worktree_id")),
  "target_cwd" TEXT,
  "target_worktree_id" TEXT COLLATE NOCASE CHECK ("target_worktree_id" IS NULL OR canopy_uuid("target_worktree_id")),
  "worktree_attempts" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("worktree_attempts")),
  "sessions" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("sessions")),
  "local_files" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("local_files")),
  "expected_head" TEXT NOT NULL DEFAULT '',
  "branch" TEXT NOT NULL DEFAULT '',
  "state" TEXT NOT NULL,
  "phase" TEXT NOT NULL DEFAULT '',
  "bytes" INTEGER NOT NULL DEFAULT 0,
  "total_bytes" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT NOT NULL DEFAULT '',
  "frozen_schedules" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("frozen_schedules")),
  "cleanup_pending" INTEGER NOT NULL DEFAULT false CHECK ("cleanup_pending" IN (0, 1)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT thread_transfers_check CHECK (source_worker_id <> target_worker_id),
  CONSTRAINT thread_transfers_state_check CHECK (state IN ('preparing', 'prepared', 'committed', 'done', 'aborted')),
  CONSTRAINT thread_transfers_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT thread_transfers_source_worker_id_fkey FOREIGN KEY (source_worker_id) REFERENCES workers(id),
  CONSTRAINT thread_transfers_source_workspace_id_fkey FOREIGN KEY (source_workspace_id) REFERENCES project_workspaces(id),
  CONSTRAINT thread_transfers_target_worker_id_fkey FOREIGN KEY (target_worker_id) REFERENCES workers(id),
  CONSTRAINT thread_transfers_target_workspace_id_fkey FOREIGN KEY (target_workspace_id) REFERENCES project_workspaces(id),
  CONSTRAINT thread_transfers_target_worktree_id_fkey FOREIGN KEY (target_worktree_id) REFERENCES worktrees(id),
  CONSTRAINT thread_transfers_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT thread_transfers_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE thread_visuals (
  "visual_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("visual_id")),
  "version" INTEGER NOT NULL CHECK ("version" BETWEEN -2147483648 AND 2147483647),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "call_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("call_id")),
  "item_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "height" INTEGER NOT NULL CHECK ("height" BETWEEN -2147483648 AND 2147483647),
  "schema_version" INTEGER NOT NULL CHECK ("schema_version" BETWEEN -2147483648 AND 2147483647),
  "kit_version" INTEGER NOT NULL CHECK ("kit_version" BETWEEN -2147483648 AND 2147483647),
  "spec" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "html_document" INTEGER NOT NULL DEFAULT false CHECK ("html_document" IN (0, 1)),
  CONSTRAINT thread_visuals_description_check CHECK (length(description) >= 1 AND length(description) <= 1000),
  CONSTRAINT thread_visuals_height_check CHECK (height >= 160 AND height <= 720),
  CONSTRAINT thread_visuals_spec_check CHECK (octet_length(spec) <=
CASE
    WHEN html_document THEN 3145740
    ELSE 131072
END),
  CONSTRAINT thread_visuals_title_check CHECK (length(title) >= 1 AND length(title) <= 100),
  CONSTRAINT thread_visuals_version_check CHECK (version >= 1 AND version <= 1000),
  CONSTRAINT thread_visuals_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT thread_visuals_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES turns(id) ON DELETE CASCADE,
  CONSTRAINT thread_visuals_pkey PRIMARY KEY (visual_id, version),
  CONSTRAINT thread_visuals_call_id_key UNIQUE (call_id)
) STRICT;
