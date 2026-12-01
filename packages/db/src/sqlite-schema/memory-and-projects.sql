CREATE TABLE memory_habit_evidence (
  "habit_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("habit_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "message_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("message_id")),
  "family_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("family_id")),
  "created_at" TEXT NOT NULL CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT memory_habit_evidence_family_id_fkey FOREIGN KEY (family_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT memory_habit_evidence_habit_id_fkey FOREIGN KEY (habit_id) REFERENCES memory_habits(id) ON DELETE CASCADE,
  CONSTRAINT memory_habit_evidence_message_id_fkey FOREIGN KEY (message_id) REFERENCES memory_reflection_checked(message_id) ON DELETE CASCADE,
  CONSTRAINT memory_habit_evidence_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT memory_habit_evidence_pkey PRIMARY KEY (habit_id, message_id)
) STRICT;

CREATE TABLE memory_habit_thread_contexts (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "rules" TEXT NOT NULL CHECK (json_valid("rules")),
  "revoked_turn_id" TEXT COLLATE NOCASE CHECK ("revoked_turn_id" IS NULL OR canopy_uuid("revoked_turn_id")),
  CONSTRAINT memory_habit_thread_contexts_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT memory_habit_thread_contexts_pkey PRIMARY KEY (thread_id)
) STRICT;

CREATE TABLE memory_habits (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "habit_key" TEXT NOT NULL,
  "reversed_at" TEXT CHECK ("reversed_at" IS NULL OR canopy_timestamp("reversed_at", 6)),
  "rule" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "note_id" TEXT COLLATE NOCASE CHECK ("note_id" IS NULL OR canopy_uuid("note_id")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT memory_habits_revision_check CHECK (revision > 0),
  CONSTRAINT memory_habits_state_check CHECK (state IN ('observing', 'pending', 'approved', 'rejected', 'suspended')),
  CONSTRAINT memory_habits_note_id_fkey FOREIGN KEY (note_id) REFERENCES agent_memory_notes(id) ON DELETE SET NULL,
  CONSTRAINT memory_habits_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT memory_habits_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT memory_habits_pkey PRIMARY KEY (id),
  CONSTRAINT memory_habits_note_id_key UNIQUE (note_id),
  CONSTRAINT memory_habits_owner_user_id_project_id_habit_key_key UNIQUE (owner_user_id, project_id, habit_key)
) STRICT;

CREATE TABLE memory_reflection_checked (
  "message_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("message_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "steer_id" TEXT COLLATE NOCASE CHECK ("steer_id" IS NULL OR canopy_uuid("steer_id")),
  "run_id" TEXT COLLATE NOCASE CHECK ("run_id" IS NULL OR canopy_uuid("run_id")),
  CONSTRAINT memory_reflection_checked_check CHECK (message_id = COALESCE(steer_id, turn_id)),
  CONSTRAINT memory_reflection_checked_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_checked_owner_user_id_run_id_fkey FOREIGN KEY (owner_user_id, run_id) REFERENCES memory_reflection_runs(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_checked_owner_user_id_thread_id_fkey FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_checked_steer_id_fkey FOREIGN KEY (steer_id) REFERENCES turn_steers(id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_checked_turn_id_thread_id_fkey FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_checked_pkey PRIMARY KEY (message_id)
) STRICT;

CREATE TABLE memory_reflection_runs (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "settings_revision" INTEGER NOT NULL CHECK ("settings_revision" BETWEEN -2147483648 AND 2147483647),
  "created_at" TEXT NOT NULL CHECK (canopy_timestamp("created_at", 6)),
  "lease_until" TEXT NOT NULL CHECK (canopy_timestamp("lease_until", 6)),
  "state" TEXT NOT NULL,
  CONSTRAINT memory_reflection_runs_state_check CHECK (state IN ('running', 'unknown', 'completed', 'failed', 'invalid', 'superseded')),
  CONSTRAINT memory_reflection_runs_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_runs_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_runs_pkey PRIMARY KEY (id),
  CONSTRAINT memory_reflection_runs_owner_user_id_id_key UNIQUE (owner_user_id, id)
) STRICT;

CREATE TABLE memory_reflection_settings (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "enabled" INTEGER NOT NULL DEFAULT false CHECK ("enabled" IN (0, 1)),
  "interval_minutes" INTEGER NOT NULL DEFAULT 1440 CHECK ("interval_minutes" BETWEEN -2147483648 AND 2147483647),
  "project_ids" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("project_ids", 'uuid')),
  "worker_id" TEXT COLLATE NOCASE CHECK ("worker_id" IS NULL OR canopy_uuid("worker_id")),
  "provider" INTEGER NOT NULL DEFAULT 0 CHECK ("provider" BETWEEN -2147483648 AND 2147483647),
  "profile_id" TEXT NOT NULL DEFAULT '',
  "model" TEXT NOT NULL DEFAULT '',
  "effort" TEXT NOT NULL DEFAULT '',
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "next_run_at" TEXT CHECK ("next_run_at" IS NULL OR canopy_timestamp("next_run_at", 6)),
  "last_run_at" TEXT CHECK ("last_run_at" IS NULL OR canopy_timestamp("last_run_at", 6)),
  "last_run_state" TEXT NOT NULL DEFAULT '',
  "history_start" TEXT CHECK ("history_start" IS NULL OR canopy_timestamp("history_start", 6)),
  "last_attempt_at" TEXT CHECK ("last_attempt_at" IS NULL OR canopy_timestamp("last_attempt_at", 6)),
  "last_project_id" TEXT COLLATE NOCASE CHECK ("last_project_id" IS NULL OR canopy_uuid("last_project_id")),
  CONSTRAINT memory_reflection_settings_interval_minutes_check CHECK (interval_minutes IN (60, 360, 720, 1440, 4320, 10080)),
  CONSTRAINT memory_reflection_settings_provider_check CHECK (provider >= 0 AND provider <= 3),
  CONSTRAINT memory_reflection_settings_revision_check CHECK (revision > 0),
  CONSTRAINT memory_reflection_settings_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT memory_reflection_settings_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT memory_reflection_settings_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE project_agent_role_legacy_sources (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "workspace_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("workspace_id")),
  "worktree_id" TEXT COLLATE NOCASE CHECK ("worktree_id" IS NULL OR canopy_uuid("worktree_id")),
  "checkout" TEXT NOT NULL,
  "completed" INTEGER NOT NULL DEFAULT false CHECK ("completed" IN (0, 1)),
  "cursor" TEXT NOT NULL DEFAULT '',
  "issues" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("issues")),
  CONSTRAINT project_agent_role_legacy_sources_check CHECK (id = COALESCE(worktree_id, workspace_id)),
  CONSTRAINT project_agent_role_legacy_sources_checkout_check CHECK (checkout <> ''),
  CONSTRAINT project_agent_role_legacy_sources_issues_check CHECK (json_type(issues) = 'array'),
  CONSTRAINT project_agent_role_legacy_sources_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES project_workspaces(id) ON DELETE CASCADE,
  CONSTRAINT project_agent_role_legacy_sources_worktree_id_fkey FOREIGN KEY (worktree_id) REFERENCES worktrees(id) ON DELETE CASCADE,
  CONSTRAINT project_agent_role_legacy_sources_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE project_agent_roles (
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "slug" TEXT NOT NULL,
  "revision" TEXT NOT NULL,
  "markdown" BLOB,
  "frontmatter_bytes" INTEGER CHECK ("frontmatter_bytes" IS NULL OR "frontmatter_bytes" BETWEEN -2147483648 AND 2147483647),
  "provider_binding" TEXT CHECK ("provider_binding" IS NULL OR json_valid("provider_binding")),
  "adopted_revision" TEXT,
  CONSTRAINT project_agent_roles_adopted_revision_check CHECK (adopted_revision REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT project_agent_roles_check CHECK (frontmatter_bytes >= 1 AND frontmatter_bytes <= octet_length(markdown)),
  CONSTRAINT project_agent_roles_check1 CHECK ((markdown IS NULL) = (frontmatter_bytes IS NULL)),
  CONSTRAINT project_agent_roles_markdown_check CHECK (octet_length(markdown) >= 1 AND octet_length(markdown) <= 65536),
  CONSTRAINT project_agent_roles_provider_binding_check CHECK (json_type(provider_binding) = 'object'),
  CONSTRAINT project_agent_roles_revision_check CHECK (revision REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT project_agent_roles_slug_check CHECK (length(slug) <= 64 AND slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT project_agent_roles_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT project_agent_roles_pkey PRIMARY KEY (project_id, slug)
) STRICT;

CREATE TABLE project_login_decisions (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "name" TEXT NOT NULL,
  "access" TEXT NOT NULL,
  "origin" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "published_revision" INTEGER NOT NULL DEFAULT 0 CHECK ("published_revision" BETWEEN -2147483648 AND 2147483647),
  CONSTRAINT project_login_decisions_access_check CHECK (access IN ('browser', 'file')),
  CONSTRAINT project_login_decisions_origin_check CHECK (origin IS NULL OR length(origin) <= 2048),
  CONSTRAINT project_login_decisions_status_check CHECK (status IN ('pending', 'allowed', 'declined', 'expired', 'revoked')),
  CONSTRAINT project_login_decisions_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT project_login_decisions_turn FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id) ON DELETE CASCADE,
  CONSTRAINT project_login_decisions_pkey PRIMARY KEY (id),
  CONSTRAINT project_login_decisions_turn_id_name_access_key UNIQUE (turn_id, name, access)
) STRICT;

CREATE TABLE project_logins (
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "name" TEXT NOT NULL,
  "ciphertext" BLOB NOT NULL,
  "key_id" TEXT NOT NULL,
  "login" TEXT NOT NULL CHECK (json_valid("login")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT project_logins_name_check CHECK ((name COLLATE BINARY) REGEXP '^[A-Za-z_][A-Za-z0-9_]{0,127}$'),
  CONSTRAINT project_logins_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT project_logins_pkey PRIMARY KEY (project_id, name)
) STRICT;

CREATE TABLE project_secret_leases (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "worker_epoch" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'saved',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "expires_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+900 seconds')) CHECK (canopy_timestamp("expires_at", 6)),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "applied_revision" INTEGER NOT NULL DEFAULT 0 CHECK ("applied_revision" BETWEEN -2147483648 AND 2147483647),
  "applied_epoch" INTEGER,
  "file_path" TEXT,
  "last_delivery_at" TEXT CHECK ("last_delivery_at" IS NULL OR canopy_timestamp("last_delivery_at", 6)),
  "last_delivery_epoch" INTEGER,
  "last_delivery_revision" INTEGER CHECK ("last_delivery_revision" IS NULL OR "last_delivery_revision" BETWEEN -2147483648 AND 2147483647),
  "published_revision" INTEGER NOT NULL DEFAULT 0 CHECK ("published_revision" BETWEEN -2147483648 AND 2147483647),
  "login" INTEGER NOT NULL DEFAULT false CHECK ("login" IN (0, 1)),
  "memory_only" INTEGER NOT NULL DEFAULT false CHECK ("memory_only" IN (0, 1)),
  "origin" TEXT,
  "admission" TEXT,
  "value_released" INTEGER DEFAULT false CHECK ("value_released" IS NULL OR "value_released" IN (0, 1)),
  CONSTRAINT project_secret_leases_admission_check CHECK (admission IS NULL OR length(admission) <= 128),
  CONSTRAINT project_secret_leases_check CHECK (expires_at > created_at AND expires_at <= canopy_timestamp_add(created_at,900000)),
  CONSTRAINT project_secret_leases_check1 CHECK (status = 'saved' OR file_path IS NULL),
  CONSTRAINT project_secret_leases_memory_login CHECK (login OR NOT memory_only),
  CONSTRAINT project_secret_leases_origin_check CHECK (origin IS NULL OR length(origin) <= 2048),
  CONSTRAINT project_secret_leases_status_check CHECK (status IN ('saved', 'revoked', 'expired')),
  CONSTRAINT project_secret_leases_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT project_secret_leases_turn FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id) ON DELETE CASCADE,
  CONSTRAINT project_secret_leases_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT project_secret_leases_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE project_secrets (
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "name" TEXT NOT NULL,
  "ciphertext" BLOB NOT NULL,
  "key_id" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT project_secrets_name_check CHECK ((name COLLATE BINARY) REGEXP '^[A-Za-z_][A-Za-z0-9_]{0,127}$'),
  CONSTRAINT project_secrets_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT project_secrets_pkey PRIMARY KEY (project_id, name)
) STRICT;

CREATE TABLE project_settings (
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "settings" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("settings")),
  "version" INTEGER NOT NULL,
  "updated_by" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("updated_by")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT project_settings_version_check CHECK (version > 0),
  CONSTRAINT project_settings_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT project_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id),
  CONSTRAINT project_settings_pkey PRIMARY KEY (project_id)
) STRICT;

CREATE TABLE project_workspaces (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "root_path" TEXT NOT NULL,
  "label" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "archived_at" TEXT CHECK ("archived_at" IS NULL OR canopy_timestamp("archived_at", 6)),
  "git_origin" TEXT NOT NULL DEFAULT '',
  CONSTRAINT project_workspaces_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT project_workspaces_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT project_workspaces_pkey PRIMARY KEY (id),
  CONSTRAINT project_workspaces_id_project_id_worker_id_key UNIQUE (id, project_id, worker_id)
) STRICT;

CREATE TABLE projects (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "archived_at" TEXT CHECK ("archived_at" IS NULL OR canopy_timestamp("archived_at", 6)),
  "kind" TEXT NOT NULL DEFAULT 'project',
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "config_deleted" INTEGER NOT NULL DEFAULT false CHECK ("config_deleted" IN (0, 1)),
  "color" TEXT,
  "image_base64" TEXT,
  CONSTRAINT projects_check CHECK (color IS NULL OR kind = 'project' AND (color = '' OR color REGEXP '^#[0-9a-f]{6}$')),
  CONSTRAINT projects_check1 CHECK (image_base64 IS NULL OR kind = 'project' AND (image_base64 = '' OR length(image_base64) <= 24576 AND (length(image_base64) % 4) = 0 AND image_base64 REGEXP '^iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAMAAAD04JH5[A-Za-z0-9+/]+={0,2}$')),
  CONSTRAINT projects_kind_check CHECK (kind IN ('project', 'scratch')),
  CONSTRAINT projects_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT projects_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE provider_instance_workers (
  "harness" TEXT NOT NULL,
  "instance_id" TEXT NOT NULL,
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "enabled" INTEGER CHECK ("enabled" IS NULL OR "enabled" IN (0, 1)),
  "overrides" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("overrides")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "proxy_id" TEXT COLLATE NOCASE CHECK ("proxy_id" IS NULL OR canopy_uuid("proxy_id")),
  CONSTRAINT provider_instance_workers_acp_native CHECK (harness <> 'acp' OR proxy_id IS NULL AND json_remove(overrides, '$.binaryPath', '$.launchArgs', '$.env') = '{}'),
  CONSTRAINT provider_instance_workers_antigravity_native CHECK (harness <> 'antigravity' OR proxy_id IS NULL),
  CONSTRAINT provider_instance_workers_harness_instance_id_fkey FOREIGN KEY (harness, instance_id) REFERENCES provider_instances(harness, id) ON DELETE CASCADE,
  CONSTRAINT provider_instance_workers_proxy_id_fkey FOREIGN KEY (proxy_id) REFERENCES proxies(id),
  CONSTRAINT provider_instance_workers_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT provider_instance_workers_pkey PRIMARY KEY (harness, instance_id, worker_id)
) STRICT;

CREATE TABLE provider_instances (
  "harness" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "label" TEXT NOT NULL DEFAULT '',
  "kind" TEXT NOT NULL,
  "base_url" TEXT NOT NULL DEFAULT '',
  "api_key" TEXT CHECK ("api_key" IS NULL OR json_valid("api_key")),
  "env" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("env")),
  "runtime" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("runtime")),
  "accent_color" TEXT NOT NULL DEFAULT '',
  "favorites" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("favorites", 'text')),
  "hidden_models" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("hidden_models", 'text')),
  "shown_models" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("shown_models", 'text')),
  "custom_models" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("custom_models", 'text')),
  "all_workers" INTEGER NOT NULL DEFAULT false CHECK ("all_workers" IN (0, 1)),
  "built_in" INTEGER NOT NULL DEFAULT false CHECK ("built_in" IN (0, 1)),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_by" TEXT COLLATE NOCASE CHECK ("created_by" IS NULL OR canopy_uuid("created_by")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "proxy_id" TEXT COLLATE NOCASE CHECK ("proxy_id" IS NULL OR canopy_uuid("proxy_id")),
  CONSTRAINT provider_instances_accent_color_check CHECK (accent_color REGEXP '^(#[0-9a-f]{6})?$'),
  CONSTRAINT provider_instances_acp_native CHECK (harness <> 'acp' OR kind = 'native' AND proxy_id IS NULL AND created_by IS NOT NULL AND id <> 'native' AND COALESCE(trim(runtime ->> 'binaryPath'), '') <> '' AND json_remove(runtime, '$.binaryPath', '$.launchArgs') = '{}'),
  CONSTRAINT provider_instances_antigravity_native CHECK (harness <> 'antigravity' OR kind = 'native' AND proxy_id IS NULL),
  CONSTRAINT provider_instances_built_in CHECK (NOT built_in OR id = 'native'),
  CONSTRAINT provider_instances_endpoint CHECK (kind = 'endpoint' OR base_url = '' AND api_key IS NULL),
  CONSTRAINT provider_instances_harness_check CHECK (harness IN ('claude', 'codex', 'grok', 'antigravity', 'acp')),
  CONSTRAINT provider_instances_id_check CHECK (id REGEXP '^[a-z0-9][a-z0-9_-]{0,62}$'),
  CONSTRAINT provider_instances_kind_check CHECK (kind IN ('native', 'endpoint')),
  CONSTRAINT provider_instances_label_check CHECK (length(label) <= 80),
  CONSTRAINT provider_instances_revision_check CHECK (revision > 0),
  CONSTRAINT provider_instances_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT provider_instances_proxy_id_fkey FOREIGN KEY (proxy_id) REFERENCES proxies(id),
  CONSTRAINT provider_instances_pkey PRIMARY KEY (harness, id)
) STRICT;

CREATE TABLE provider_usage (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "provider" INTEGER NOT NULL CHECK ("provider" BETWEEN -2147483648 AND 2147483647),
  "profile_id" TEXT NOT NULL,
  "account_key" TEXT NOT NULL,
  "config_version" INTEGER NOT NULL,
  "snapshot" TEXT NOT NULL CHECK (json_valid("snapshot")),
  "observed_at" TEXT NOT NULL CHECK (canopy_timestamp("observed_at", 6)),
  CONSTRAINT provider_usage_account_key_check CHECK (length(account_key) = 64),
  CONSTRAINT provider_usage_provider_check CHECK (provider IN (1, 2, 3)),
  CONSTRAINT provider_usage_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT provider_usage_pkey PRIMARY KEY (worker_id, provider, profile_id)
) STRICT;

CREATE TABLE proxies (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "base_url" TEXT NOT NULL,
  "secret_id" TEXT COLLATE NOCASE CHECK ("secret_id" IS NULL OR canopy_uuid("secret_id")),
  "fingerprint" TEXT NOT NULL,
  "codex" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("codex")),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "worker_scoped" INTEGER NOT NULL DEFAULT false CHECK ("worker_scoped" IN (0, 1)),
  "management_secret_id" TEXT COLLATE NOCASE CHECK ("management_secret_id" IS NULL OR canopy_uuid("management_secret_id")),
  "management_status" TEXT CHECK ("management_status" IS NULL OR json_valid("management_status")),
  "management_identity" TEXT,
  "management_read_at" TEXT CHECK ("management_read_at" IS NULL OR canopy_timestamp("management_read_at", 6)),
  "management_read_identity" TEXT,
  "account_plans" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("account_plans")),
  CONSTRAINT proxies_account_plans_check CHECK (json_type(account_plans) = 'object'),
  CONSTRAINT proxies_kind_check CHECK (kind IN ('cliproxyapi', 'anthropic', 'openai')),
  CONSTRAINT proxies_name_check CHECK (length(name) >= 1 AND length(name) <= 80),
  CONSTRAINT proxies_revision_check CHECK (revision > 0),
  CONSTRAINT proxies_management_secret_id_fkey FOREIGN KEY (management_secret_id) REFERENCES secrets(id),
  CONSTRAINT proxies_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT proxies_secret_id_fkey FOREIGN KEY (secret_id) REFERENCES secrets(id),
  CONSTRAINT proxies_pkey PRIMARY KEY (id),
  CONSTRAINT proxies_owner_user_id_id_key UNIQUE (owner_user_id, id)
) STRICT;

CREATE TABLE secrets (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE CHECK ("owner_user_id" IS NULL OR canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "ciphertext" BLOB NOT NULL,
  "key_id" TEXT NOT NULL,
  "created_by" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("created_by")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "rotated_at" TEXT CHECK ("rotated_at" IS NULL OR canopy_timestamp("rotated_at", 6)),
  CONSTRAINT secrets_name_check CHECK (name REGEXP '^[a-z0-9][a-z0-9_.-]{0,62}$'),
  CONSTRAINT secrets_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT secrets_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT secrets_pkey PRIMARY KEY (id)
) STRICT;
