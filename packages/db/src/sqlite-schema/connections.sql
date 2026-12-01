CREATE TABLE connector_accounts (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "connector_type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "namespace" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "transport" TEXT NOT NULL,
  "auth_kind" TEXT NOT NULL,
  "credentials" BLOB,
  "key_id" TEXT NOT NULL DEFAULT 'env-v1',
  "legacy_headers" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("legacy_headers")),
  "status" TEXT NOT NULL,
  "all_bots" INTEGER NOT NULL DEFAULT false CHECK ("all_bots" IN (0, 1)),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "tools" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("tools")),
  "last_used_at" TEXT CHECK ("last_used_at" IS NULL OR canopy_timestamp("last_used_at", 6)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "error" TEXT CHECK ("error" IS NULL OR json_valid("error")),
  "slack_team_id" TEXT,
  "slack_refresh_attempt" TEXT COLLATE NOCASE CHECK ("slack_refresh_attempt" IS NULL OR canopy_uuid("slack_refresh_attempt")),
  "slack_refresh_started_at" TEXT CHECK ("slack_refresh_started_at" IS NULL OR canopy_timestamp("slack_refresh_started_at", 6)),
  "all_projects" INTEGER NOT NULL DEFAULT false CHECK ("all_projects" IN (0, 1)),
  "no_project" INTEGER NOT NULL DEFAULT false CHECK ("no_project" IN (0, 1)),
  "github_account_id" TEXT COLLATE NOCASE CHECK ("github_account_id" IS NULL OR canopy_uuid("github_account_id")),
  "github_repository_id" TEXT,
  "github_repository_name" TEXT,
  "github_allow_writes" INTEGER NOT NULL DEFAULT false CHECK ("github_allow_writes" IN (0, 1)),
  CONSTRAINT connector_account_binding CHECK (
CASE
    WHEN connector_type = 'github_repository' THEN github_account_id IS NOT NULL AND github_repository_id IS NOT NULL AND github_repository_id REGEXP '^[1-9][0-9]{0,19}$' AND github_repository_name IS NOT NULL AND github_repository_name = name AND github_repository_name REGEXP '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$' AND (substr(name, 1, instr(name,'/') - 1) NOT IN ('.', '..')) AND (substr(name, instr(name,'/') + 1) NOT IN ('.', '..')) AND auth_kind = 'github_app' AND credentials IS NULL AND json(legacy_headers) = '{}' AND transport = 'http' AND url = 'https://api.github.com' AND NOT all_projects AND NOT no_project AND NOT all_bots
    ELSE (auth_kind IN ('oauth', 'headers')) AND github_account_id IS NULL AND github_repository_id IS NULL AND github_repository_name IS NULL AND NOT github_allow_writes
END),
  CONSTRAINT connector_accounts_status_check CHECK (status IN ('connected', 'needs_reconnect', 'error', 'disconnected')),
  CONSTRAINT connector_accounts_transport_check CHECK (transport IN ('http', 'sse')),
  CONSTRAINT connector_accounts_url_check CHECK (url REGEXP '^https?://'),
  CONSTRAINT connector_accounts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT github_connector_owner FOREIGN KEY (owner_user_id, github_account_id) REFERENCES github_accounts(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT connector_accounts_pkey PRIMARY KEY (id),
  CONSTRAINT connector_accounts_namespace_key UNIQUE (namespace),
  CONSTRAINT connector_accounts_owner_id UNIQUE (owner_user_id, id)
) STRICT;

CREATE TABLE connector_audit (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "account_id" TEXT COLLATE NOCASE CHECK ("account_id" IS NULL OR canopy_uuid("account_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "worker_id" TEXT COLLATE NOCASE CHECK ("worker_id" IS NULL OR canopy_uuid("worker_id")),
  "thread_id" TEXT COLLATE NOCASE CHECK ("thread_id" IS NULL OR canopy_uuid("thread_id")),
  "bot_id" TEXT COLLATE NOCASE CHECK ("bot_id" IS NULL OR canopy_uuid("bot_id")),
  "tool" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT connector_audit_account_id_fkey FOREIGN KEY (account_id) REFERENCES connector_accounts(id) ON DELETE SET NULL,
  CONSTRAINT connector_audit_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT connector_audit_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT connector_audit_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT connector_audit_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id)
) STRICT;

CREATE TABLE connector_bot_grants (
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  CONSTRAINT connector_bot_grants_account_id_fkey FOREIGN KEY (account_id) REFERENCES connector_accounts(id) ON DELETE CASCADE,
  CONSTRAINT connector_bot_grants_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE,
  CONSTRAINT connector_bot_grants_pkey PRIMARY KEY (account_id, bot_id)
) STRICT;

CREATE TABLE connector_executions (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "thread_id" TEXT COLLATE NOCASE CHECK ("thread_id" IS NULL OR canopy_uuid("thread_id")),
  "bot_id" TEXT COLLATE NOCASE CHECK ("bot_id" IS NULL OR canopy_uuid("bot_id")),
  "tool" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "result" TEXT CHECK ("result" IS NULL OR json_valid("result")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "finished_at" TEXT CHECK ("finished_at" IS NULL OR canopy_timestamp("finished_at", 6)),
  CONSTRAINT connector_executions_check CHECK (((thread_id IS NOT NULL) + (bot_id IS NOT NULL)) = 1),
  CONSTRAINT connector_executions_status_check CHECK (status IN ('running', 'completed', 'error')),
  CONSTRAINT connector_executions_account_id_fkey FOREIGN KEY (account_id) REFERENCES connector_accounts(id) ON DELETE CASCADE,
  CONSTRAINT connector_executions_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT connector_executions_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT connector_executions_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT connector_executions_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE connector_oauth_apps (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "connector_type" TEXT NOT NULL,
  "credentials" BLOB NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "client_id" TEXT,
  CONSTRAINT connector_oauth_apps_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT connector_oauth_apps_pkey PRIMARY KEY (owner_user_id, connector_type)
) STRICT;

CREATE TABLE connector_oauth_states (
  "state_hash" TEXT NOT NULL,
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "browser_hash" TEXT NOT NULL,
  "credentials" BLOB NOT NULL,
  "account_revision" INTEGER NOT NULL,
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "consumed_at" TEXT CHECK ("consumed_at" IS NULL OR canopy_timestamp("consumed_at", 6)),
  "completed_at" TEXT CHECK ("completed_at" IS NULL OR canopy_timestamp("completed_at", 6)),
  CONSTRAINT connector_oauth_states_account_id_fkey FOREIGN KEY (account_id) REFERENCES connector_accounts(id) ON DELETE CASCADE,
  CONSTRAINT connector_oauth_states_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT connector_oauth_states_pkey PRIMARY KEY (state_hash)
) STRICT;

CREATE TABLE connector_project_grants (
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "project_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("project_id")),
  CONSTRAINT connector_project_grants_account_id_fkey FOREIGN KEY (account_id) REFERENCES connector_accounts(id) ON DELETE CASCADE,
  CONSTRAINT connector_project_grants_pkey PRIMARY KEY (account_id, project_id)
) STRICT;

CREATE TABLE messenger_accounts (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'slack',
  "external_id" TEXT NOT NULL,
  "credentials" BLOB NOT NULL,
  "enabled" INTEGER NOT NULL DEFAULT true CHECK ("enabled" IN (0, 1)),
  "status" TEXT NOT NULL DEFAULT 'connecting',
  "lease_holder" TEXT,
  "lease_token" TEXT COLLATE NOCASE CHECK ("lease_token" IS NULL OR canopy_uuid("lease_token")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  "deleted_at" TEXT CHECK ("deleted_at" IS NULL OR canopy_timestamp("deleted_at", 6)),
  "connector_account_id" TEXT COLLATE NOCASE CHECK ("connector_account_id" IS NULL OR canopy_uuid("connector_account_id")),
  "connector_client_id" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "refresh_attempt" TEXT COLLATE NOCASE CHECK ("refresh_attempt" IS NULL OR canopy_uuid("refresh_attempt")),
  "refresh_started_at" TEXT CHECK ("refresh_started_at" IS NULL OR canopy_timestamp("refresh_started_at", 6)),
  "connector_team_id" TEXT,
  CONSTRAINT messenger_accounts_provider_check CHECK (provider IN ('slack', 'telegram', 'discord')),
  CONSTRAINT messenger_accounts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT messenger_connector_owner FOREIGN KEY (connector_account_id, owner_user_id) REFERENCES connector_accounts(id, owner_user_id),
  CONSTRAINT messenger_accounts_pkey PRIMARY KEY (id),
  CONSTRAINT messenger_accounts_id_owner_user_id_key UNIQUE (id, owner_user_id)
) STRICT;

CREATE TABLE messenger_events (
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "event_id" TEXT NOT NULL,
  "received_at" TEXT NOT NULL CHECK (canopy_timestamp("received_at", 6)),
  CONSTRAINT messenger_events_account_id_fkey FOREIGN KEY (account_id) REFERENCES messenger_accounts(id),
  CONSTRAINT messenger_events_pkey PRIMARY KEY (account_id, event_id)
) STRICT;

CREATE TABLE messenger_outbound (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "conversation_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("conversation_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "channel_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "lease_token" TEXT COLLATE NOCASE CHECK ("lease_token" IS NULL OR canopy_uuid("lease_token")),
  "available_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("available_at", 6)),
  "message_id" TEXT,
  CONSTRAINT messenger_outbound_status_check CHECK (status IN ('pending', 'sending', 'sent', 'uncertain', 'failed')),
  CONSTRAINT messenger_outbound_account_id_fkey FOREIGN KEY (account_id) REFERENCES messenger_accounts(id),
  CONSTRAINT messenger_outbound_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES bot_channel_conversations(id),
  CONSTRAINT messenger_outbound_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT messenger_outbound_pkey PRIMARY KEY (id),
  CONSTRAINT messenger_outbound_turn_id_key UNIQUE (turn_id)
) STRICT;

CREATE TABLE messenger_outbound_files (
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "attachment_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("attachment_id")),
  "ordinal" INTEGER NOT NULL CHECK ("ordinal" BETWEEN -2147483648 AND 2147483647),
  CONSTRAINT messenger_outbound_files_ordinal_check CHECK (ordinal >= 1 AND ordinal <= 10),
  CONSTRAINT messenger_outbound_files_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  CONSTRAINT messenger_outbound_files_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id) ON DELETE CASCADE,
  CONSTRAINT messenger_outbound_files_pkey PRIMARY KEY (turn_id, attachment_id),
  CONSTRAINT messenger_outbound_files_turn_id_ordinal_key UNIQUE (turn_id, ordinal)
) STRICT;

CREATE TABLE mobile_devices (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "last_seen_at" TEXT CHECK ("last_seen_at" IS NULL OR canopy_timestamp("last_seen_at", 6)),
  "revoked_at" TEXT CHECK ("revoked_at" IS NULL OR canopy_timestamp("revoked_at", 6)),
  "pairing_version" INTEGER NOT NULL DEFAULT 1 CHECK ("pairing_version" BETWEEN -2147483648 AND 2147483647),
  "client_kind" TEXT NOT NULL DEFAULT 'mobile',
  CONSTRAINT mobile_devices_client_kind_check CHECK (client_kind IN ('mobile', 'desktop')),
  CONSTRAINT mobile_devices_name_check CHECK (length(name) >= 1 AND length(name) <= 100),
  CONSTRAINT mobile_devices_platform_check CHECK (client_kind = 'mobile' AND (platform IN ('ios', 'android')) OR client_kind = 'desktop' AND (platform IN ('linux', 'darwin', 'win32'))),
  CONSTRAINT mobile_devices_token_hash_check CHECK (token_hash REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT mobile_devices_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT mobile_devices_pkey PRIMARY KEY (id),
  CONSTRAINT mobile_devices_token_hash_key UNIQUE (token_hash)
) STRICT;

CREATE TABLE mobile_pairings (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "code_hash" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "used_at" TEXT CHECK ("used_at" IS NULL OR canopy_timestamp("used_at", 6)),
  "revoked_at" TEXT CHECK ("revoked_at" IS NULL OR canopy_timestamp("revoked_at", 6)),
  "device_id" TEXT COLLATE NOCASE CHECK ("device_id" IS NULL OR canopy_uuid("device_id")),
  "client_kind" TEXT NOT NULL DEFAULT 'mobile',
  CONSTRAINT mobile_pairings_check CHECK (expires_at > created_at),
  CONSTRAINT mobile_pairings_check1 CHECK ((used_at IS NULL) = (device_id IS NULL)),
  CONSTRAINT mobile_pairings_client_kind_check CHECK (client_kind IN ('mobile', 'desktop')),
  CONSTRAINT mobile_pairings_code_hash_check CHECK (code_hash REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT mobile_pairings_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id),
  CONSTRAINT mobile_pairings_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT mobile_pairings_pkey PRIMARY KEY (id),
  CONSTRAINT mobile_pairings_code_hash_key UNIQUE (code_hash)
) STRICT;

CREATE TABLE mobile_push_enrollments (
  "device_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("device_id")),
  "request_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("request_id")),
  "relay_id" TEXT COLLATE NOCASE CHECK ("relay_id" IS NULL OR canopy_uuid("relay_id")),
  "origin" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "expo_token_hash" BLOB NOT NULL,
  "encrypted_token" BLOB NOT NULL,
  "encrypted_claim" BLOB,
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  CONSTRAINT mobile_push_enrollments_platform_check CHECK (platform IN ('ios', 'android')),
  CONSTRAINT mobile_push_enrollments_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id) ON DELETE CASCADE,
  CONSTRAINT mobile_push_enrollments_pkey PRIMARY KEY (device_id)
) STRICT;

CREATE TABLE mobile_push_grants (
  "device_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("device_id")),
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "origin" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "expo_token_hash" BLOB NOT NULL,
  "encrypted_bearer" BLOB NOT NULL,
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "reattest_due" INTEGER NOT NULL DEFAULT false CHECK ("reattest_due" IN (0, 1)),
  CONSTRAINT mobile_push_grants_platform_check CHECK (platform IN ('ios', 'android')),
  CONSTRAINT mobile_push_grants_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id) ON DELETE CASCADE,
  CONSTRAINT mobile_push_grants_pkey PRIMARY KEY (device_id)
) STRICT;

CREATE TABLE mobile_push_outbox (
  "id" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("id")),
  "device_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("device_id")),
  "registration_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("registration_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "destination_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("destination_id")),
  "event_kind" TEXT NOT NULL,
  "event_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("event_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "next_attempt_at" TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK ("next_attempt_at" IS NULL OR canopy_timestamp("next_attempt_at", 6)),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN -2147483648 AND 2147483647),
  "ticket_id" TEXT,
  "dismiss_at" TEXT CHECK ("dismiss_at" IS NULL OR canopy_timestamp("dismiss_at", 6)),
  "dismissed_at" TEXT CHECK ("dismissed_at" IS NULL OR canopy_timestamp("dismissed_at", 6)),
  "dismiss_attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("dismiss_attempts" BETWEEN -2147483648 AND 2147483647),
  CONSTRAINT mobile_push_outbox_event_kind_check CHECK (event_kind IN ('turn', 'interaction', 'message', 'approval')),
  CONSTRAINT mobile_push_outbox_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id) ON DELETE CASCADE,
  CONSTRAINT mobile_push_outbox_pkey PRIMARY KEY (id),
  CONSTRAINT mobile_push_outbox_registration_id_event_kind_event_id_key UNIQUE (registration_id, event_kind, event_id)
) STRICT;

CREATE TABLE mobile_push_relay_settings (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "origin" TEXT,
  "encrypted_bearer" BLOB,
  "key_id" TEXT,
  "ca_pem" TEXT,
  "use_managed" INTEGER NOT NULL DEFAULT false CHECK ("use_managed" IN (0, 1)),
  CONSTRAINT mobile_push_relay_choice CHECK (origin IS NOT NULL AND encrypted_bearer IS NOT NULL AND key_id IS NOT NULL OR origin IS NULL AND encrypted_bearer IS NULL AND key_id IS NULL AND ca_pem IS NULL),
  CONSTRAINT mobile_push_relay_settings_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT mobile_push_relay_settings_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE mobile_push_revocations (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "device_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("device_id")),
  "origin" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "expo_token_hash" BLOB NOT NULL,
  "encrypted_bearer" BLOB NOT NULL,
  "next_attempt_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("next_attempt_at", 6)),
  "expires_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+90 days')) CHECK (canopy_timestamp("expires_at", 6)),
  CONSTRAINT mobile_push_revocations_platform_check CHECK (platform IN ('ios', 'android')),
  CONSTRAINT mobile_push_revocations_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE mobile_push_subscriptions (
  "device_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("device_id")),
  "registration_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("registration_id")),
  "registration_hash" BLOB NOT NULL,
  "encrypted_token" BLOB NOT NULL,
  "encrypted_preview_key" BLOB NOT NULL,
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "managed_grant_id" TEXT COLLATE NOCASE CHECK ("managed_grant_id" IS NULL OR canopy_uuid("managed_grant_id")),
  "last_dismissal_at" TEXT CHECK ("last_dismissal_at" IS NULL OR canopy_timestamp("last_dismissal_at", 6)),
  CONSTRAINT mobile_push_subscriptions_device_id_fkey FOREIGN KEY (device_id) REFERENCES mobile_devices(id) ON DELETE CASCADE,
  CONSTRAINT mobile_push_subscriptions_pkey PRIMARY KEY (device_id)
) STRICT;

CREATE TABLE network_access (
  "singleton" INTEGER NOT NULL DEFAULT true CHECK ("singleton" IN (0, 1)),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "enabled" INTEGER NOT NULL DEFAULT false CHECK ("enabled" IN (0, 1)),
  "port" INTEGER CHECK ("port" IS NULL OR "port" BETWEEN -2147483648 AND 2147483647),
  "hostnames" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("hostnames", 'text')),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "tailscale_https" INTEGER NOT NULL DEFAULT false CHECK ("tailscale_https" IN (0, 1)),
  "tailscale_https_port" INTEGER CHECK ("tailscale_https_port" IS NULL OR "tailscale_https_port" BETWEEN -2147483648 AND 2147483647),
  "tailscale_front_port" INTEGER CHECK ("tailscale_front_port" IS NULL OR "tailscale_front_port" BETWEEN -2147483648 AND 2147483647),
  "tailscale_serve" TEXT CHECK ("tailscale_serve" IS NULL OR json_valid("tailscale_serve")),
  "allowed_networks" TEXT NOT NULL DEFAULT '["tailscale","lan","public","vpn"]' CHECK (canopy_valid_array("allowed_networks", 'text')),
  CONSTRAINT network_access_allowed_networks_check CHECK (canopy_array_cardinality(allowed_networks) >= 1 AND canopy_array_cardinality(allowed_networks) <= 4 AND canopy_array_subset(allowed_networks, '["tailscale", "lan", "public", "vpn"]')),
  CONSTRAINT network_access_hostnames_check CHECK (canopy_array_cardinality(hostnames) <= 8),
  CONSTRAINT network_access_port_check CHECK (port >= 1 AND port <= 65535),
  CONSTRAINT network_access_singleton_check CHECK (singleton),
  CONSTRAINT network_access_tailscale_front_port_check CHECK (tailscale_front_port >= 1 AND tailscale_front_port <= 65535),
  CONSTRAINT network_access_tailscale_https_port_check CHECK (tailscale_https_port >= 1 AND tailscale_https_port <= 65535),
  CONSTRAINT network_access_tailscale_serve_check CHECK (tailscale_serve IS NULL OR json_type(tailscale_serve) = 'object'),
  CONSTRAINT network_access_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT network_access_pkey PRIMARY KEY (singleton)
) STRICT, WITHOUT ROWID;

CREATE TABLE slack_channel_context_messages (
  "route_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("route_id")),
  "channel_id" TEXT NOT NULL,
  "message_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "slack_ts" TEXT NOT NULL CHECK (canopy_numeric("slack_ts")),
  "edited_ts" TEXT CHECK ("edited_ts" IS NULL OR canopy_numeric("edited_ts")),
  "author_id" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "own_reply" INTEGER NOT NULL DEFAULT false CHECK ("own_reply" IN (0, 1)),
  "reply_sources" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("reply_sources", 'text')),
  "deleted" INTEGER NOT NULL DEFAULT false CHECK ("deleted" IN (0, 1)),
  "change_no" INTEGER NOT NULL,
  CONSTRAINT slack_channel_context_messages_route_id_channel_id_fkey FOREIGN KEY (route_id, channel_id) REFERENCES slack_channel_contexts(route_id, channel_id) ON DELETE CASCADE,
  CONSTRAINT slack_channel_context_messages_pkey PRIMARY KEY (route_id, channel_id, message_id)
) STRICT;

CREATE TABLE slack_channel_contexts (
  "route_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("route_id")),
  "channel_id" TEXT NOT NULL,
  "epoch" INTEGER NOT NULL DEFAULT 1,
  "head" INTEGER NOT NULL DEFAULT 0,
  "cursor" INTEGER NOT NULL DEFAULT 0,
  "next_analysis_at" TEXT NOT NULL DEFAULT '-infinity' CHECK (canopy_timestamp("next_analysis_at", 6)),
  "lease_id" TEXT COLLATE NOCASE CHECK ("lease_id" IS NULL OR canopy_uuid("lease_id")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  CONSTRAINT slack_channel_contexts_route_id_fkey FOREIGN KEY (route_id) REFERENCES bot_channel_routes(id),
  CONSTRAINT slack_channel_contexts_pkey PRIMARY KEY (route_id, channel_id)
) STRICT;

CREATE TABLE slack_channel_topics (
  "route_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("route_id")),
  "channel_id" TEXT NOT NULL,
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "title" TEXT NOT NULL,
  "aliases" TEXT NOT NULL CHECK (canopy_valid_array("aliases", 'text')),
  "summary" TEXT NOT NULL,
  "is_open" INTEGER NOT NULL CHECK ("is_open" IN (0, 1)),
  "source_ids" TEXT NOT NULL CHECK (canopy_valid_array("source_ids", 'text')),
  "roots" TEXT NOT NULL CHECK (canopy_valid_array("roots", 'text')),
  "authors" TEXT NOT NULL CHECK (canopy_valid_array("authors", 'text')),
  "dependencies" TEXT NOT NULL CHECK (canopy_valid_array("dependencies", 'text')),
  "search" TEXT NOT NULL,
  "activity" TEXT NOT NULL CHECK (canopy_numeric("activity")),
  CONSTRAINT slack_channel_topics_route_id_channel_id_fkey FOREIGN KEY (route_id, channel_id) REFERENCES slack_channel_contexts(route_id, channel_id) ON DELETE CASCADE,
  CONSTRAINT slack_channel_topics_pkey PRIMARY KEY (route_id, channel_id, id)
) STRICT;
