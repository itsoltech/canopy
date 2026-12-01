CREATE TABLE computer_agent_calls (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "peer_node_id" TEXT NOT NULL,
  "call_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("call_id")),
  "direction" TEXT NOT NULL,
  "actor_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("actor_id")),
  "actor_kind" TEXT NOT NULL,
  "source_routine_id" TEXT COLLATE NOCASE CHECK ("source_routine_id" IS NULL OR canopy_uuid("source_routine_id")),
  "source_routine_title" TEXT NOT NULL DEFAULT '',
  "target_id" TEXT COLLATE NOCASE CHECK ("target_id" IS NULL OR canopy_uuid("target_id")),
  "target_kind" TEXT,
  "target_turn_id" TEXT COLLATE NOCASE CHECK ("target_turn_id" IS NULL OR canopy_uuid("target_turn_id")),
  "target_steer_id" TEXT COLLATE NOCASE CHECK ("target_steer_id" IS NULL OR canopy_uuid("target_steer_id")),
  "operation" TEXT NOT NULL,
  "result" TEXT CHECK ("result" IS NULL OR json_valid("result")),
  "hops" INTEGER NOT NULL CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "notify" INTEGER NOT NULL DEFAULT true CHECK ("notify" IN (0, 1)),
  "parent_link" INTEGER NOT NULL DEFAULT false CHECK ("parent_link" IN (0, 1)),
  "detached" INTEGER NOT NULL DEFAULT false CHECK ("detached" IN (0, 1)),
  "report_status" TEXT NOT NULL DEFAULT 'pending',
  CONSTRAINT computer_agent_calls_actor_kind_check CHECK (actor_kind IN ('thread', 'bot')),
  CONSTRAINT computer_agent_calls_direction_check CHECK (direction IN ('incoming', 'outgoing')),
  CONSTRAINT computer_agent_calls_hops_check CHECK (hops >= 0),
  CONSTRAINT computer_agent_calls_report_status_check CHECK (report_status IN ('pending', 'delivered', 'dropped')),
  CONSTRAINT computer_agent_calls_target_kind_check CHECK (target_kind IN ('thread', 'bot')),
  CONSTRAINT computer_agent_calls_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_agent_calls_pkey PRIMARY KEY (owner_user_id, peer_node_id, call_id, direction)
) STRICT;

CREATE TABLE computer_agent_events (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "peer_node_id" TEXT NOT NULL,
  "call_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("call_id")),
  "event_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("event_id")),
  CONSTRAINT computer_agent_events_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_agent_events_pkey PRIMARY KEY (owner_user_id, peer_node_id, call_id, event_id)
) STRICT;

CREATE TABLE computer_bot_mirror_state (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "cursor" TEXT NOT NULL,
  CONSTRAINT computer_bot_mirror_state_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_bot_mirror_state_pkey PRIMARY KEY (owner_user_id, origin_node_id)
) STRICT;

CREATE TABLE computer_identity (
  "singleton" INTEGER NOT NULL DEFAULT true CHECK ("singleton" IN (0, 1)),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "node_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "certificate" TEXT NOT NULL,
  "private_key" BLOB NOT NULL,
  "lan_discovery" INTEGER NOT NULL DEFAULT true CHECK ("lan_discovery" IN (0, 1)),
  "relay_revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT computer_identity_singleton_check CHECK (singleton),
  CONSTRAINT computer_identity_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_identity_pkey PRIMARY KEY (singleton),
  CONSTRAINT computer_identity_node_id_key UNIQUE (node_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE computer_mirror_bots (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "snapshot" BLOB NOT NULL,
  CONSTRAINT computer_mirror_bots_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_mirror_bots_pkey PRIMARY KEY (owner_user_id, origin_node_id, bot_id)
) STRICT;

CREATE TABLE computer_mirror_generations (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "generation" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("generation")),
  "subscription_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("subscription_id")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  CONSTRAINT computer_mirror_generations_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_mirror_state(owner_user_id, origin_node_id) ON DELETE CASCADE,
  CONSTRAINT computer_mirror_generations_pkey PRIMARY KEY (owner_user_id, origin_node_id, generation)
) STRICT;

CREATE TABLE computer_mirror_state (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "cursor" TEXT NOT NULL DEFAULT '',
  "generation" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("generation")),
  "overview" BLOB,
  "subscription_id" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("subscription_id")),
  CONSTRAINT computer_mirror_state_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_mirror_state_pkey PRIMARY KEY (owner_user_id, origin_node_id)
) STRICT;

CREATE TABLE computer_mirror_threads (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "generation" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("generation")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "snapshot" BLOB NOT NULL,
  "thread_metadata" BLOB NOT NULL,
  CONSTRAINT computer_mirror_threads_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_mirror_state(owner_user_id, origin_node_id) ON DELETE CASCADE,
  CONSTRAINT computer_mirror_threads_pkey PRIMARY KEY (owner_user_id, origin_node_id, generation, thread_id)
) STRICT;

CREATE TABLE computer_move_file_sessions (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "move_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("move_id")),
  "provider_thread_id" TEXT NOT NULL,
  CONSTRAINT computer_move_file_sessions_move_id_fkey FOREIGN KEY (move_id) REFERENCES computer_move_files(move_id) ON DELETE CASCADE,
  CONSTRAINT computer_move_file_sessions_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_move_file_sessions_pkey PRIMARY KEY (owner_user_id, provider_thread_id)
) STRICT;

CREATE TABLE computer_move_files (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "move_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("move_id")),
  "peer_node_id" TEXT NOT NULL,
  "token" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("token")),
  "workspace_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("workspace_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "worktree_attempts" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("worktree_attempts")),
  "worktree_id" TEXT COLLATE NOCASE CHECK ("worktree_id" IS NULL OR canopy_uuid("worktree_id")),
  "worktree_path" TEXT,
  "sessions" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("sessions")),
  "state" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT computer_move_files_state_check CHECK (state IN ('receiving', 'applied', 'staged', 'kept', 'dropping', 'done')),
  CONSTRAINT computer_move_files_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_move_files_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT computer_move_files_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES project_workspaces(id),
  CONSTRAINT computer_move_files_pkey PRIMARY KEY (move_id),
  CONSTRAINT computer_move_files_token_key UNIQUE (token)
) STRICT;

CREATE TABLE computer_moved_threads (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "from_node_id" TEXT NOT NULL,
  "history" BLOB NOT NULL,
  "ordinal_turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("ordinal_turn_id")),
  "moved_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("moved_at", 6)),
  "history_hash" TEXT GENERATED ALWAYS AS (md5(history)) STORED,
  CONSTRAINT computer_moved_threads_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT computer_moved_threads_pkey PRIMARY KEY (thread_id)
) STRICT;

CREATE TABLE computer_moves (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "role" TEXT NOT NULL,
  "peer_node_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "item_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("item_id")),
  "batch_id" TEXT COLLATE NOCASE CHECK ("batch_id" IS NULL OR canopy_uuid("batch_id")),
  "title" TEXT NOT NULL DEFAULT '',
  "state" TEXT NOT NULL,
  "placement" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("placement")),
  "payload" BLOB,
  "redo" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("redo")),
  "frozen" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("frozen")),
  "error" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT computer_moves_check CHECK (role = 'source' AND (state IN ('preparing', 'committed', 'done', 'aborting', 'aborted')) OR role = 'target' AND (state IN ('prepared', 'committed', 'done', 'aborted'))),
  CONSTRAINT computer_moves_check1 CHECK (payload IS NULL OR role = 'target'),
  CONSTRAINT computer_moves_kind_check CHECK (kind IN ('thread', 'bot')),
  CONSTRAINT computer_moves_role_check CHECK (role IN ('source', 'target')),
  CONSTRAINT computer_moves_state_check CHECK (state IN ('preparing', 'prepared', 'committed', 'done', 'aborting', 'aborted')),
  CONSTRAINT computer_moves_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_moves_pkey PRIMARY KEY (owner_user_id, id)
) STRICT;

CREATE TABLE computer_pairing_budget (
  "singleton" INTEGER NOT NULL DEFAULT true CHECK ("singleton" IN (0, 1)),
  "window_start" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("window_start", 6)),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN -2147483648 AND 2147483647),
  CONSTRAINT computer_pairing_budget_singleton_check CHECK (singleton),
  CONSTRAINT computer_pairing_budget_pkey PRIMARY KEY (singleton)
) STRICT, WITHOUT ROWID;

CREATE TABLE computer_pairings (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "secret_hash" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "used_at" TEXT CHECK ("used_at" IS NULL OR canopy_timestamp("used_at", 6)),
  "revoked_at" TEXT CHECK ("revoked_at" IS NULL OR canopy_timestamp("revoked_at", 6)),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN -2147483648 AND 2147483647),
  "share_config" INTEGER NOT NULL DEFAULT true CHECK ("share_config" IN (0, 1)),
  CONSTRAINT computer_pairings_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_pairings_pkey PRIMARY KEY (id),
  CONSTRAINT computer_pairings_secret_hash_key UNIQUE (secret_hash)
) STRICT;

CREATE TABLE computer_peers (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "node_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "display_name" TEXT NOT NULL DEFAULT '',
  "certificate" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "linked_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("linked_at", 6)),
  "app_version" TEXT NOT NULL DEFAULT '',
  "min_protocol" INTEGER NOT NULL DEFAULT 0 CHECK ("min_protocol" BETWEEN -2147483648 AND 2147483647),
  "max_protocol" INTEGER NOT NULL DEFAULT 0 CHECK ("max_protocol" BETWEEN -2147483648 AND 2147483647),
  "status" TEXT NOT NULL DEFAULT 'unreachable',
  "status_since" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("status_since", 6)),
  "last_seen" TEXT CHECK ("last_seen" IS NULL OR canopy_timestamp("last_seen", 6)),
  "update_node_id" TEXT NOT NULL DEFAULT '',
  "capabilities" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("capabilities")),
  "relay_revision" INTEGER NOT NULL DEFAULT 0,
  "via_node_id" TEXT,
  "relay_role" TEXT NOT NULL DEFAULT '',
  "share_config" INTEGER NOT NULL DEFAULT true CHECK ("share_config" IN (0, 1)),
  "peer_share_config" INTEGER NOT NULL DEFAULT true CHECK ("peer_share_config" IN (0, 1)),
  "share_config_revision" INTEGER NOT NULL DEFAULT 0,
  "peer_share_config_revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT computer_relay_role CHECK (via_node_id IS NULL AND relay_role = '' OR via_node_id IS NOT NULL AND via_node_id <> node_id AND (relay_role IN ('home', 'origin', 'both')) AND certificate = '' AND fingerprint = ''),
  CONSTRAINT computer_peers_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_relay_via FOREIGN KEY (owner_user_id, via_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_peers_pkey PRIMARY KEY (owner_user_id, node_id)
) STRICT;

CREATE TABLE computer_redirects (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "item_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("item_id")),
  "kind" TEXT NOT NULL,
  "home_node_id" TEXT NOT NULL,
  "home_name" TEXT NOT NULL DEFAULT '',
  "from_node_id" TEXT NOT NULL,
  "moved_at" TEXT NOT NULL CHECK (canopy_timestamp("moved_at", 6)),
  "basis" TEXT NOT NULL,
  CONSTRAINT computer_redirects_basis_check CHECK (basis IN ('local_move', 'former_home')),
  CONSTRAINT computer_redirects_kind_check CHECK (kind IN ('thread', 'bot')),
  CONSTRAINT computer_redirects_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_redirects_pkey PRIMARY KEY (owner_user_id, kind, item_id, from_node_id)
) STRICT;

CREATE TABLE computer_relay_grants (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "recipient_node_id" TEXT NOT NULL,
  "home_node_id" TEXT NOT NULL,
  CONSTRAINT computer_relay_grants_check CHECK (recipient_node_id <> home_node_id),
  CONSTRAINT computer_relay_grants_owner_user_id_home_node_id_fkey FOREIGN KEY (owner_user_id, home_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_relay_grants_owner_user_id_recipient_node_id_fkey FOREIGN KEY (owner_user_id, recipient_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_relay_grants_pkey PRIMARY KEY (owner_user_id, recipient_node_id, home_node_id)
) STRICT;

CREATE TABLE computer_revocations (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "node_id" TEXT NOT NULL,
  CONSTRAINT computer_revocations_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_revocations_pkey PRIMARY KEY (owner_user_id, node_id)
) STRICT;

CREATE TABLE computer_routes (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "node_id" TEXT NOT NULL,
  "address" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "added_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("added_at", 6)),
  "last_success" TEXT CHECK ("last_success" IS NULL OR canopy_timestamp("last_success", 6)),
  "last_failure" TEXT CHECK ("last_failure" IS NULL OR canopy_timestamp("last_failure", 6)),
  "latency_ms" INTEGER CHECK ("latency_ms" IS NULL OR "latency_ms" BETWEEN -2147483648 AND 2147483647),
  "withdrawn_at" TEXT CHECK ("withdrawn_at" IS NULL OR canopy_timestamp("withdrawn_at", 6)),
  CONSTRAINT computer_routes_latency_ms_check CHECK (latency_ms >= 0),
  CONSTRAINT computer_routes_source_check CHECK (source IN ('manual', 'lan', 'announced')),
  CONSTRAINT computer_routes_owner_user_id_node_id_fkey FOREIGN KEY (owner_user_id, node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_routes_pkey PRIMARY KEY (owner_user_id, node_id, address)
) STRICT;

CREATE TABLE computer_thread_changes (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "revision" INTEGER NOT NULL,
  "thread_id" TEXT COLLATE NOCASE CHECK ("thread_id" IS NULL OR canopy_uuid("thread_id")),
  "entity_kind" TEXT,
  "entity_id" TEXT,
  CONSTRAINT computer_thread_changes_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_thread_changes_pkey PRIMARY KEY (owner_user_id, revision)
) STRICT;

CREATE TABLE computer_thread_clock (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("epoch")),
  "revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT computer_thread_clock_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT computer_thread_clock_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE computer_thread_panels (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin_node_id" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "payload" BLOB NOT NULL,
  CONSTRAINT computer_thread_panels_owner_user_id_origin_node_id_fkey FOREIGN KEY (owner_user_id, origin_node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT computer_thread_panels_pkey PRIMARY KEY (owner_user_id, origin_node_id, thread_id)
) STRICT;

CREATE TABLE config_aliases (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "kind" TEXT NOT NULL,
  "alias_id" TEXT NOT NULL,
  "global_id" TEXT NOT NULL,
  CONSTRAINT config_aliases_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT config_aliases_pkey PRIMARY KEY (owner_user_id, kind, alias_id)
) STRICT;

CREATE TABLE config_clock (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("epoch")),
  "revision" INTEGER NOT NULL DEFAULT 0,
  "hlc" TEXT NOT NULL DEFAULT '',
  CONSTRAINT config_clock_revision_check CHECK (revision >= 0),
  CONSTRAINT config_clock_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT config_clock_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE config_history (
  "id" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "kind" TEXT NOT NULL,
  "global_id" TEXT NOT NULL,
  "field" TEXT NOT NULL,
  "value" TEXT NOT NULL CHECK (json_valid("value")),
  "hlc" TEXT NOT NULL,
  "node_id" TEXT NOT NULL,
  "notice_node_id" TEXT NOT NULL,
  "secret" INTEGER NOT NULL DEFAULT false CHECK ("secret" IN (0, 1)),
  "superseded_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("superseded_at", 6)),
  "state" TEXT NOT NULL DEFAULT 'open',
  "reason" TEXT NOT NULL DEFAULT 'concurrent',
  "ciphertext" BLOB,
  "ancestry" TEXT NOT NULL DEFAULT '{"prev": "", "seen": []}' CHECK (json_valid("ancestry")),
  CONSTRAINT config_history_state_check CHECK (state IN ('open', 'dismissed', 'restored')),
  CONSTRAINT config_history_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT config_history_pkey PRIMARY KEY (id),
  CONSTRAINT config_history_owner_user_id_kind_global_id_field_hlc_key UNIQUE (owner_user_id, kind, global_id, field, hlc)
) STRICT;

CREATE TABLE config_items (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "kind" TEXT NOT NULL,
  "global_id" TEXT NOT NULL,
  "local_id" TEXT NOT NULL DEFAULT '',
  "home_node_id" TEXT NOT NULL DEFAULT '',
  "identity" TEXT NOT NULL DEFAULT '',
  "fields" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("fields")),
  "deleted" TEXT NOT NULL DEFAULT '{"hlc": "", "prev": "", "value": false}' CHECK (json_valid("deleted")),
  "revision" INTEGER NOT NULL,
  "schema_version" INTEGER NOT NULL DEFAULT 1 CHECK ("schema_version" BETWEEN -2147483648 AND 2147483647),
  "unsupported" TEXT NOT NULL DEFAULT '',
  CONSTRAINT config_items_home_named CHECK ((kind NOT IN ('worker', 'computer')) OR home_node_id <> ''),
  CONSTRAINT config_items_schema_version_check CHECK (schema_version > 0),
  CONSTRAINT config_items_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT config_items_pkey PRIMARY KEY (owner_user_id, kind, global_id)
) STRICT;

CREATE TABLE config_peer_cursors (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "node_id" TEXT NOT NULL,
  "cursor" TEXT NOT NULL DEFAULT '',
  CONSTRAINT config_peer_cursors_owner_user_id_node_id_fkey FOREIGN KEY (owner_user_id, node_id) REFERENCES computer_peers(owner_user_id, node_id) ON DELETE CASCADE,
  CONSTRAINT config_peer_cursors_pkey PRIMARY KEY (owner_user_id, node_id)
) STRICT;

CREATE TABLE config_secrets (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "kind" TEXT NOT NULL,
  "global_id" TEXT NOT NULL,
  "field" TEXT NOT NULL,
  "hlc" TEXT NOT NULL,
  "ciphertext" BLOB NOT NULL,
  "secret_id" TEXT COLLATE NOCASE CHECK ("secret_id" IS NULL OR canopy_uuid("secret_id")),
  CONSTRAINT config_secrets_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT config_secrets_pkey PRIMARY KEY (owner_user_id, kind, global_id, field, hlc)
) STRICT;
