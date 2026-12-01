CREATE TABLE agent_bus_calls (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "source_thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("source_thread_id")),
  "source_turn_id" TEXT COLLATE NOCASE CHECK ("source_turn_id" IS NULL OR canopy_uuid("source_turn_id")),
  "source_item_id" TEXT,
  "tool" TEXT NOT NULL,
  "arguments" TEXT NOT NULL CHECK (json_valid("arguments")),
  "status" TEXT NOT NULL DEFAULT 'requested',
  "result" TEXT CHECK ("result" IS NULL OR json_valid("result")),
  "error" TEXT,
  "target_thread_id" TEXT COLLATE NOCASE CHECK ("target_thread_id" IS NULL OR canopy_uuid("target_thread_id")),
  "target_turn_id" TEXT COLLATE NOCASE CHECK ("target_turn_id" IS NULL OR canopy_uuid("target_turn_id")),
  "hops" INTEGER CHECK ("hops" IS NULL OR "hops" BETWEEN -2147483648 AND 2147483647),
  "notify" INTEGER NOT NULL DEFAULT false CHECK ("notify" IN (0, 1)),
  "notify_status" TEXT,
  "notified_turn_id" TEXT COLLATE NOCASE CHECK ("notified_turn_id" IS NULL OR canopy_uuid("notified_turn_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "completed_at" TEXT CHECK ("completed_at" IS NULL OR canopy_timestamp("completed_at", 6)),
  "notified_steer_id" TEXT COLLATE NOCASE CHECK ("notified_steer_id" IS NULL OR canopy_uuid("notified_steer_id")),
  "message_consumed" TEXT,
  CONSTRAINT agent_bus_calls_hops_check CHECK (hops >= 1),
  CONSTRAINT agent_bus_calls_message_consumed CHECK (message_consumed IS NULL OR tool = 'send_message'),
  CONSTRAINT agent_bus_calls_message_consumed_check CHECK (message_consumed IN ('consumed_by_wait', 'consumed_by_read', 'deduplicated')),
  CONSTRAINT agent_bus_calls_notify_status_check CHECK (notify_status IN ('pending', 'steering', 'delivered', 'cancelled', 'consumed_by_wait', 'consumed_by_read', 'superseded')),
  CONSTRAINT agent_bus_calls_result CHECK ((status = 'requested') = (completed_at IS NULL)),
  CONSTRAINT agent_bus_calls_status_check CHECK (status IN ('requested', 'completed', 'failed')),
  CONSTRAINT agent_bus_calls_notified_steer_id_fkey FOREIGN KEY (notified_steer_id) REFERENCES turn_steers(id),
  CONSTRAINT agent_bus_calls_notified_turn_id_source_thread_id_fkey FOREIGN KEY (notified_turn_id, source_thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT agent_bus_calls_source_thread_id_fkey FOREIGN KEY (source_thread_id) REFERENCES threads(id),
  CONSTRAINT agent_bus_calls_source_turn_id_source_thread_id_fkey FOREIGN KEY (source_turn_id, source_thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT agent_bus_calls_target_thread_id_fkey FOREIGN KEY (target_thread_id) REFERENCES threads(id),
  CONSTRAINT agent_bus_calls_target_turn_id_target_thread_id_fkey FOREIGN KEY (target_turn_id, target_thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT agent_bus_calls_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE agent_environments (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT agent_environments_revision_check CHECK (revision >= 0),
  CONSTRAINT agent_environments_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT agent_environments_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE agent_marketplace_catalogs (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "content_hash" TEXT NOT NULL,
  "plugins" TEXT NOT NULL CHECK (json_valid("plugins")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT agent_marketplace_catalogs_plugins_check CHECK (json_type(plugins) = 'array'),
  CONSTRAINT agent_marketplace_catalogs_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT agent_marketplace_catalogs_pkey PRIMARY KEY (owner_user_id, content_hash)
) STRICT;

CREATE TABLE agent_marketplace_previews (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "preview" TEXT NOT NULL CHECK (json_valid("preview")),
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  CONSTRAINT agent_marketplace_previews_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT agent_marketplace_previews_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE agent_marketplaces (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "marketplace" TEXT NOT NULL CHECK (json_valid("marketplace")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT agent_marketplaces_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT agent_marketplaces_pkey PRIMARY KEY (id),
  CONSTRAINT agent_marketplaces_owner_user_id_id_key UNIQUE (owner_user_id, id)
) STRICT;

CREATE TABLE agent_memory_notes (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "scope_key" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "aliases" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("aliases", 'text')),
  "pinned" INTEGER NOT NULL DEFAULT false CHECK ("pinned" IN (0, 1)),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "source_kind" TEXT,
  "source_id" TEXT COLLATE NOCASE CHECK ("source_id" IS NULL OR canopy_uuid("source_id")),
  "source_turn_id" TEXT COLLATE NOCASE CHECK ("source_turn_id" IS NULL OR canopy_uuid("source_turn_id")),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 3)),
  "created_at" TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK ("created_at" IS NULL OR canopy_timestamp("created_at", 3)),
  CONSTRAINT agent_memory_notes_aliases_check CHECK (canopy_array_cardinality(aliases) <= 8),
  CONSTRAINT agent_memory_notes_body_check CHECK (length(body) >= 1 AND length(body) <= 4000 AND body REGEXP '[^\t-\r \u0085\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]'),
  CONSTRAINT agent_memory_notes_check CHECK (((source_kind IS NOT NULL) + (source_id IS NOT NULL) + (source_turn_id IS NOT NULL)) IN (0, 3)),
  CONSTRAINT agent_memory_notes_revision_check CHECK (revision > 0),
  CONSTRAINT agent_memory_notes_source_kind_check CHECK (source_kind IN ('thread', 'bot')),
  CONSTRAINT agent_memory_notes_title_check CHECK (length(title) >= 1 AND length(title) <= 160 AND title REGEXP '[^\t-\r \u0085\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]'),
  CONSTRAINT agent_memory_notes_owner_user_id_scope_key_fkey FOREIGN KEY (owner_user_id, scope_key) REFERENCES agent_memory_scopes(owner_user_id, scope_key) ON DELETE CASCADE,
  CONSTRAINT agent_memory_notes_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE agent_memory_operations (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "operation_id" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "note_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("note_id")),
  "note_revision" INTEGER NOT NULL CHECK ("note_revision" BETWEEN -2147483648 AND 2147483647),
  CONSTRAINT agent_memory_operations_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT agent_memory_operations_pkey PRIMARY KEY (owner_user_id, operation_id)
) STRICT;

CREATE TABLE agent_memory_scopes (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "project_id" TEXT COLLATE NOCASE CHECK ("project_id" IS NULL OR canopy_uuid("project_id")),
  "worker_id" TEXT COLLATE NOCASE CHECK ("worker_id" IS NULL OR canopy_uuid("worker_id")),
  "bot_id" TEXT COLLATE NOCASE CHECK ("bot_id" IS NULL OR canopy_uuid("bot_id")),
  "conversation_id" TEXT COLLATE NOCASE CHECK ("conversation_id" IS NULL OR canopy_uuid("conversation_id")),
  "scope_key" TEXT GENERATED ALWAYS AS (
CASE
    WHEN worker_id IS NOT NULL THEN (('worker:' || project_id) || ':') || worker_id
    WHEN project_id IS NOT NULL THEN 'project:' || project_id
    WHEN conversation_id IS NOT NULL THEN ((('conversation:' || bot_id) || ':') || conversation_id) || COALESCE(':' || slack_context_epoch, '')
    ELSE 'bot:' || bot_id
END) STORED NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "slack_context_epoch" INTEGER,
  CONSTRAINT agent_memory_scopes_check CHECK (project_id IS NOT NULL AND bot_id IS NULL AND conversation_id IS NULL OR bot_id IS NOT NULL AND project_id IS NULL AND worker_id IS NULL),
  CONSTRAINT agent_memory_scopes_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE,
  CONSTRAINT agent_memory_scopes_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES bot_channel_conversations(id) ON DELETE CASCADE,
  CONSTRAINT agent_memory_scopes_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT agent_memory_scopes_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT agent_memory_scopes_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT agent_memory_scopes_pkey UNIQUE (owner_user_id, scope_key)
) STRICT;

CREATE TABLE agent_plugin_versions (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "plugin_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("plugin_id")),
  "version" INTEGER NOT NULL,
  "plugin" TEXT NOT NULL CHECK (json_valid("plugin")),
  "content_hash" TEXT NOT NULL DEFAULT '',
  CONSTRAINT agent_plugin_versions_version_check CHECK (version > 0),
  CONSTRAINT agent_plugin_versions_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT agent_plugin_versions_pkey PRIMARY KEY (owner_user_id, plugin_id, version)
) STRICT;

CREATE TABLE agent_plugins (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "plugin" TEXT NOT NULL CHECK (json_valid("plugin")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT agent_plugins_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT agent_plugins_pkey PRIMARY KEY (id),
  CONSTRAINT agent_plugins_owner_user_id_id_key UNIQUE (owner_user_id, id)
) STRICT;

CREATE TABLE agent_skill_source_previews (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "preview" TEXT NOT NULL CHECK (json_valid("preview")),
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  CONSTRAINT agent_skill_source_previews_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT agent_skill_source_previews_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE agent_skill_versions (
  "skill_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("skill_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "version" INTEGER NOT NULL,
  "artifact" TEXT NOT NULL CHECK (json_valid("artifact")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "source_commit" TEXT NOT NULL DEFAULT '',
  "content_hash" TEXT NOT NULL DEFAULT '',
  CONSTRAINT agent_skill_versions_artifact_check CHECK (json_type(artifact) = 'object'),
  CONSTRAINT agent_skill_versions_version_check CHECK (version > 0),
  CONSTRAINT agent_skill_versions_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT agent_skill_versions_pkey PRIMARY KEY (skill_id, owner_user_id, version)
) STRICT;

CREATE TABLE agent_skills (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "definition" TEXT NOT NULL CHECK (json_valid("definition")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT agent_skills_definition_check CHECK (json_type(definition) = 'object'),
  CONSTRAINT agent_skills_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT agent_skills_pkey PRIMARY KEY (id),
  CONSTRAINT agent_skills_id_owner_user_id_key UNIQUE (id, owner_user_id)
) STRICT;

CREATE TABLE agents (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "scope" TEXT NOT NULL,
  "owner_user_id" TEXT COLLATE NOCASE CHECK ("owner_user_id" IS NULL OR canopy_uuid("owner_user_id")),
  "kind" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "model" TEXT NOT NULL DEFAULT '',
  "instructions" TEXT NOT NULL DEFAULT '',
  "permission_mode" TEXT NOT NULL DEFAULT 'ask',
  "config" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("config")),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "created_by" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("created_by")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "archived_at" TEXT CHECK ("archived_at" IS NULL OR canopy_timestamp("archived_at", 6)),
  CONSTRAINT agents_kind_check CHECK (kind IN ('sdk', 'chat')),
  CONSTRAINT agents_kind_provider CHECK (kind = 'sdk' AND (provider IN ('claude', 'codex', 'grok', 'antigravity', 'acp')) OR kind = 'chat' AND (provider IN ('anthropic', 'openai'))),
  CONSTRAINT agents_permission_mode_check CHECK (permission_mode IN ('ask', 'accept_edits', 'read_only', 'full_auto')),
  CONSTRAINT agents_provider_check CHECK (provider IN ('claude', 'codex', 'grok', 'antigravity', 'acp', 'anthropic', 'openai')),
  CONSTRAINT agents_scope_check CHECK (scope IN ('global', 'private')),
  CONSTRAINT agents_scope_owner CHECK (scope = 'private' AND owner_user_id IS NOT NULL OR scope = 'global' AND owner_user_id IS NULL),
  CONSTRAINT agents_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT agents_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT agents_pkey PRIMARY KEY (id)
) STRICT;
