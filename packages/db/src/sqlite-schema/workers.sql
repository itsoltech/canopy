CREATE TABLE worker_commands (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "thread_id" TEXT COLLATE NOCASE CHECK ("thread_id" IS NULL OR canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE CHECK ("turn_id" IS NULL OR canopy_uuid("turn_id")),
  "client_request_id" TEXT,
  "kind" TEXT NOT NULL,
  "payload" BLOB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "delivered_epoch" INTEGER,
  "result" TEXT CHECK ("result" IS NULL OR json_valid("result")),
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "completed_at" TEXT CHECK ("completed_at" IS NULL OR canopy_timestamp("completed_at", 6)),
  "payload_pruned_at" TEXT CHECK ("payload_pruned_at" IS NULL OR canopy_timestamp("payload_pruned_at", 6)),
  "sandbox_digest" TEXT,
  CONSTRAINT worker_commands_status_check CHECK (status IN ('pending', 'delivered', 'completed', 'failed', 'expired')),
  CONSTRAINT worker_commands_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT worker_commands_turn_id_thread_id_fkey FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT worker_commands_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT worker_commands_pkey PRIMARY KEY (id),
  CONSTRAINT worker_commands_client_request_id_key UNIQUE (client_request_id)
) STRICT;

CREATE TABLE worker_config_history (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "version" INTEGER NOT NULL,
  "config" TEXT NOT NULL CHECK (json_valid("config")),
  "updated_by" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("updated_by")),
  "updated_at" TEXT NOT NULL CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT worker_config_history_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id),
  CONSTRAINT worker_config_history_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT worker_config_history_pkey PRIMARY KEY (worker_id, version)
) STRICT;

CREATE TABLE worker_config_secrets (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "secret_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("secret_id")),
  CONSTRAINT worker_config_secrets_secret_id_fkey FOREIGN KEY (secret_id) REFERENCES secrets(id),
  CONSTRAINT worker_config_secrets_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES worker_configs(worker_id) ON DELETE CASCADE,
  CONSTRAINT worker_config_secrets_pkey PRIMARY KEY (worker_id, secret_id)
) STRICT;

CREATE TABLE worker_configs (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "version" INTEGER NOT NULL,
  "config" TEXT NOT NULL CHECK (json_valid("config")),
  "updated_by" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("updated_by")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "applied_version" INTEGER,
  "applied_ok" INTEGER CHECK ("applied_ok" IS NULL OR "applied_ok" IN (0, 1)),
  "applied_at" TEXT CHECK ("applied_at" IS NULL OR canopy_timestamp("applied_at", 6)),
  "apply_report" TEXT CHECK ("apply_report" IS NULL OR json_valid("apply_report")),
  "profile_names" TEXT GENERATED ALWAYS AS (canopy_worker_profile_names(config)) STORED CHECK ("profile_names" IS NULL OR json_valid("profile_names")),
  CONSTRAINT worker_configs_applied_not_ahead CHECK (applied_version IS NULL OR applied_version <= version),
  CONSTRAINT worker_configs_applied_together CHECK ((applied_version IS NULL) = (applied_at IS NULL) AND (applied_at IS NULL) = (applied_ok IS NULL)),
  CONSTRAINT worker_configs_version_check CHECK (version > 0),
  CONSTRAINT worker_configs_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id),
  CONSTRAINT worker_configs_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT worker_configs_pkey PRIMARY KEY (worker_id)
) STRICT;

CREATE TABLE worker_connections (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "instance_id" TEXT NOT NULL,
  "epoch" INTEGER NOT NULL,
  "connected_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("connected_at", 6)),
  "bot_journal_id" TEXT,
  "bot_journal_pending" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("bot_journal_pending")),
  "bot_presence_until" TEXT CHECK ("bot_presence_until" IS NULL OR canopy_timestamp("bot_presence_until", 6)),
  CONSTRAINT worker_connections_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT worker_connections_pkey PRIMARY KEY (worker_id)
) STRICT;

CREATE TABLE worker_enrollments (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "used_at" TEXT CHECK ("used_at" IS NULL OR canopy_timestamp("used_at", 6)),
  "revoked_at" TEXT CHECK ("revoked_at" IS NULL OR canopy_timestamp("revoked_at", 6)),
  "worker_id" TEXT COLLATE NOCASE CHECK ("worker_id" IS NULL OR canopy_uuid("worker_id")),
  "tags" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("tags", 'text')),
  CONSTRAINT worker_enrollments_check CHECK (expires_at > created_at),
  CONSTRAINT worker_enrollments_check1 CHECK ((used_at IS NULL) = (worker_id IS NULL)),
  CONSTRAINT worker_enrollments_name_check CHECK (length(name) >= 1 AND length(name) <= 200),
  CONSTRAINT worker_enrollments_tags_check CHECK (canopy_array_cardinality(tags) <= 32),
  CONSTRAINT worker_enrollments_token_hash_check CHECK (token_hash REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT worker_enrollments_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT worker_enrollments_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT worker_enrollments_pkey PRIMARY KEY (id),
  CONSTRAINT worker_enrollments_token_hash_key UNIQUE (token_hash)
) STRICT;

CREATE TABLE worker_environments (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "automatic_tags" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("automatic_tags", 'text')),
  "manual_tags" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("manual_tags", 'text')),
  "supported" INTEGER NOT NULL DEFAULT false CHECK ("supported" IN (0, 1)),
  "report" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("report")),
  "resolutions" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("resolutions")),
  "reported_at" TEXT CHECK ("reported_at" IS NULL OR canopy_timestamp("reported_at", 6)),
  "skills_supported" INTEGER NOT NULL DEFAULT false CHECK ("skills_supported" IN (0, 1)),
  "plugins_supported" INTEGER NOT NULL DEFAULT false CHECK ("plugins_supported" IN (0, 1)),
  CONSTRAINT worker_environments_manual_tags_check CHECK (canopy_array_cardinality(manual_tags) <= 32),
  CONSTRAINT worker_environments_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT worker_environments_pkey PRIMARY KEY (worker_id)
) STRICT;

CREATE TABLE worker_event_quarantine (
  "event_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("event_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "journal_id" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "journal_seq" INTEGER NOT NULL,
  "sqlstate" TEXT NOT NULL,
  "payload" BLOB NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "reason" TEXT NOT NULL DEFAULT 'data_error',
  "payload_discarded" INTEGER NOT NULL DEFAULT false CHECK ("payload_discarded" IN (0, 1)),
  CONSTRAINT worker_event_quarantine_reason_check CHECK (reason IN ('data_error', 'archived_thread', 'retry_exhausted')),
  CONSTRAINT worker_event_quarantine_sqlstate_check CHECK (sqlstate REGEXP '^[0-9A-Z]{5}$'),
  CONSTRAINT worker_event_quarantine_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT worker_event_quarantine_pkey PRIMARY KEY (event_id)
) STRICT;

CREATE TABLE worker_journal_cursors (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "journal_id" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "acked_seq" INTEGER NOT NULL,
  CONSTRAINT worker_journal_cursors_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT worker_journal_cursors_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT worker_journal_cursors_pkey PRIMARY KEY (worker_id, journal_id, thread_id)
) STRICT;

CREATE TABLE worker_model_catalogs (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "config_version" INTEGER NOT NULL DEFAULT 0,
  "profiles" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("profiles")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT worker_model_catalogs_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT worker_model_catalogs_pkey PRIMARY KEY (worker_id)
) STRICT;

CREATE TABLE worker_preview_uploads (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "journal_id" TEXT NOT NULL,
  "thread_scope" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "data" BLOB NOT NULL,
  "size_bytes" INTEGER GENERATED ALWAYS AS (octet_length(data)) STORED CHECK ("size_bytes" IS NULL OR "size_bytes" BETWEEN -2147483648 AND 2147483647),
  "expires_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+86400 seconds')) CHECK (canopy_timestamp("expires_at", 6)),
  CONSTRAINT worker_preview_uploads_journal_id_check CHECK (length(journal_id) <= 128),
  CONSTRAINT worker_preview_uploads_sha256_check CHECK (sha256 REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT worker_preview_uploads_size_bytes_check CHECK (size_bytes >= 0 AND size_bytes <= 8388608),
  CONSTRAINT worker_preview_uploads_thread_scope_check CHECK (thread_scope = '' OR thread_scope REGEXP '^[0-9a-f-]{36}$'),
  CONSTRAINT worker_preview_uploads_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT worker_preview_uploads_pkey PRIMARY KEY (worker_id, journal_id, thread_scope, sha256)
) STRICT;

CREATE TABLE worker_secret_delivery_cursors (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "last_id" TEXT COLLATE NOCASE CHECK ("last_id" IS NULL OR canopy_uuid("last_id")),
  CONSTRAINT worker_secret_delivery_cursors_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT worker_secret_delivery_cursors_pkey PRIMARY KEY (worker_id)
) STRICT;

CREATE TABLE worker_secret_replays (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "last_id" TEXT COLLATE NOCASE CHECK ("last_id" IS NULL OR canopy_uuid("last_id")),
  CONSTRAINT worker_secret_replays_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT worker_secret_replays_pkey PRIMARY KEY (worker_id)
) STRICT;

CREATE TABLE worker_ssh_hosts (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "host" TEXT NOT NULL,
  "port" INTEGER NOT NULL CHECK ("port" BETWEEN -2147483648 AND 2147483647),
  "fingerprint" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT worker_ssh_hosts_port_check CHECK (port >= 1 AND port <= 65535),
  CONSTRAINT worker_ssh_hosts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT worker_ssh_hosts_pkey PRIMARY KEY (owner_user_id, host, port)
) STRICT;

CREATE TABLE worker_ssh_keys (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "public_key" TEXT NOT NULL,
  "private_key" BLOB NOT NULL,
  "key_id" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT worker_ssh_keys_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT worker_ssh_keys_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE workers (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE CHECK ("owner_user_id" IS NULL OR canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "os" TEXT NOT NULL DEFAULT '',
  "arch" TEXT NOT NULL DEFAULT '',
  "version" TEXT NOT NULL DEFAULT '',
  "credential_hash" TEXT NOT NULL,
  "capabilities" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("capabilities")),
  "last_seen_at" TEXT CHECK ("last_seen_at" IS NULL OR canopy_timestamp("last_seen_at", 6)),
  "revoked_at" TEXT CHECK ("revoked_at" IS NULL OR canopy_timestamp("revoked_at", 6)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "archived_at" TEXT CHECK ("archived_at" IS NULL OR canopy_timestamp("archived_at", 6)),
  CONSTRAINT workers_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT workers_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE workspace_copies (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "source_ref" TEXT NOT NULL,
  "file_count" INTEGER NOT NULL CHECK ("file_count" BETWEEN -2147483648 AND 2147483647),
  "byte_count" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'writing',
  "directory" TEXT NOT NULL DEFAULT '',
  "workspace_id" TEXT COLLATE NOCASE CHECK ("workspace_id" IS NULL OR canopy_uuid("workspace_id")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT workspace_copies_byte_count_check CHECK (byte_count >= 0),
  CONSTRAINT workspace_copies_file_count_check CHECK (file_count >= 0),
  CONSTRAINT workspace_copies_status_check CHECK (status IN ('writing', 'committed', 'completed', 'cancelled', 'failed')),
  CONSTRAINT workspace_copies_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT workspace_copies_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT workspace_copies_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT workspace_copies_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES project_workspaces(id),
  CONSTRAINT workspace_copies_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE workspace_copy_jobs (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "source_ref" TEXT NOT NULL,
  "target_ref" TEXT NOT NULL,
  "project_ref" TEXT NOT NULL,
  "parent_path" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "target_name" TEXT NOT NULL DEFAULT '',
  "ignored_hashes" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("ignored_hashes")),
  "secret_hashes" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("secret_hashes")),
  "status" TEXT NOT NULL DEFAULT 'queued',
  "bytes" INTEGER NOT NULL DEFAULT 0,
  "total_bytes" INTEGER NOT NULL DEFAULT 0,
  "files" INTEGER NOT NULL DEFAULT 0 CHECK ("files" BETWEEN -2147483648 AND 2147483647),
  "total_files" INTEGER NOT NULL DEFAULT 0 CHECK ("total_files" BETWEEN -2147483648 AND 2147483647),
  "skipped" INTEGER NOT NULL DEFAULT 0 CHECK ("skipped" BETWEEN -2147483648 AND 2147483647),
  "workspace_ref" TEXT NOT NULL DEFAULT '',
  "error" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT workspace_copy_jobs_bytes_check CHECK (bytes >= 0),
  CONSTRAINT workspace_copy_jobs_files_check CHECK (files >= 0),
  CONSTRAINT workspace_copy_jobs_skipped_check CHECK (skipped >= 0),
  CONSTRAINT workspace_copy_jobs_status_check CHECK (status IN ('queued', 'copying', 'finishing', 'waiting', 'completed', 'failed', 'cancelled')),
  CONSTRAINT workspace_copy_jobs_total_bytes_check CHECK (total_bytes >= 0),
  CONSTRAINT workspace_copy_jobs_total_files_check CHECK (total_files >= 0),
  CONSTRAINT workspace_copy_jobs_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT workspace_copy_jobs_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE workspace_copy_presets (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "included" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("included")),
  "excluded" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("excluded")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT workspace_copy_presets_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT workspace_copy_presets_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT workspace_copy_presets_pkey PRIMARY KEY (owner_user_id, project_id)
) STRICT;

CREATE TABLE worktree_settings (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE CHECK ("project_id" IS NULL OR canopy_uuid("project_id")),
  "worker_id" TEXT COLLATE NOCASE CHECK ("worker_id" IS NULL OR canopy_uuid("worker_id")),
  "settings" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("settings")),
  "version" INTEGER NOT NULL DEFAULT 1,
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT worktree_settings_settings_check CHECK (json_type(settings) = 'object'),
  CONSTRAINT worktree_settings_version_check CHECK (version > 0),
  CONSTRAINT worktree_settings_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT worktree_settings_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT worktree_settings_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE
) STRICT;

CREATE TABLE worktrees (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "workspace_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("workspace_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "repo_root" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "branch" TEXT NOT NULL,
  "base_ref" TEXT NOT NULL DEFAULT '',
  "base_commit" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "last_used_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("last_used_at", 6)),
  "removed_at" TEXT CHECK ("removed_at" IS NULL OR canopy_timestamp("removed_at", 6)),
  "location" TEXT NOT NULL DEFAULT '',
  "removal_token" TEXT COLLATE NOCASE CHECK ("removal_token" IS NULL OR canopy_uuid("removal_token")),
  "removal_started_at" TEXT CHECK ("removal_started_at" IS NULL OR canopy_timestamp("removal_started_at", 6)),
  "removal_command" BLOB,
  "detached_commit" TEXT NOT NULL DEFAULT '',
  "branch_source" TEXT NOT NULL DEFAULT 'fixed',
  "branch_attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("branch_attempts" BETWEEN -32768 AND 32767),
  "provisional_branch" TEXT NOT NULL DEFAULT '',
  "external" INTEGER NOT NULL DEFAULT false CHECK ("external" IN (0, 1)),
  "branch_cleanup_source" BLOB,
  "branch_cleanup_authorized" INTEGER NOT NULL DEFAULT false CHECK ("branch_cleanup_authorized" IN (0, 1)),
  CONSTRAINT worktrees_branch_check CHECK (branch <> '' OR external),
  CONSTRAINT worktrees_branch_cleanup_source CHECK (branch_cleanup_source IS NULL OR removed_at IS NOT NULL AND NOT external),
  CONSTRAINT worktrees_branch_source_check CHECK (branch_source IN ('provisional', 'generated', 'kept', 'fixed')),
  CONSTRAINT worktrees_check CHECK (NOT branch_cleanup_authorized OR removal_token IS NOT NULL AND removed_at IS NULL AND NOT external),
  CONSTRAINT worktrees_path_check CHECK (path <> ''),
  CONSTRAINT worktrees_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT worktrees_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT worktrees_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT worktrees_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES project_workspaces(id) ON DELETE CASCADE,
  CONSTRAINT worktrees_pkey PRIMARY KEY (id)
) STRICT;
