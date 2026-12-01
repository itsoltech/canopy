CREATE TABLE github_accounts (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "host" TEXT NOT NULL DEFAULT 'github.com',
  "github_user_id" TEXT NOT NULL,
  "login" TEXT NOT NULL,
  "auth_kind" TEXT NOT NULL,
  "connector_account_id" TEXT COLLATE NOCASE CHECK ("connector_account_id" IS NULL OR canopy_uuid("connector_account_id")),
  "connector_revision" INTEGER,
  "status" TEXT NOT NULL,
  "credentials" BLOB,
  "key_id" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "refresh_lease" TEXT COLLATE NOCASE CHECK ("refresh_lease" IS NULL OR canopy_uuid("refresh_lease")),
  "refresh_lease_until" TEXT CHECK ("refresh_lease_until" IS NULL OR canopy_timestamp("refresh_lease_until", 6)),
  "catalog_verified_at" TEXT CHECK ("catalog_verified_at" IS NULL OR canopy_timestamp("catalog_verified_at", 6)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "account_type" TEXT NOT NULL DEFAULT 'User',
  "catalog_fingerprint" TEXT NOT NULL DEFAULT '',
  CONSTRAINT github_accounts_auth_kind_check CHECK (auth_kind IN ('device', 'pat')),
  CONSTRAINT github_accounts_check CHECK (auth_kind = 'device' AND connector_account_id IS NULL AND connector_revision IS NULL OR auth_kind = 'pat' AND credentials IS NULL AND connector_account_id IS NOT NULL AND connector_revision IS NOT NULL),
  CONSTRAINT github_accounts_check1 CHECK ((credentials IS NULL) = (key_id IS NULL)),
  CONSTRAINT github_accounts_check2 CHECK ((refresh_lease IS NULL) = (refresh_lease_until IS NULL)),
  CONSTRAINT github_accounts_check3 CHECK (status = 'connected' OR credentials IS NULL),
  CONSTRAINT github_accounts_github_user_id_check CHECK (github_user_id REGEXP '^[1-9][0-9]*$'),
  CONSTRAINT github_accounts_host_check CHECK (host = 'github.com'),
  CONSTRAINT github_accounts_revision_check CHECK (revision > 0),
  CONSTRAINT github_accounts_status_check CHECK (status IN ('connected', 'needs_reconnect', 'disconnected')),
  CONSTRAINT github_accounts_connector_owner FOREIGN KEY (owner_user_id, connector_account_id) REFERENCES connector_accounts(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_accounts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT github_accounts_pkey PRIMARY KEY (id),
  CONSTRAINT github_accounts_owner_user_id_host_github_user_id_key UNIQUE (owner_user_id, host, github_user_id),
  CONSTRAINT github_accounts_owner_user_id_id_key UNIQUE (owner_user_id, id)
) STRICT;

CREATE TABLE github_api_budgets (
  "github_user_id" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "window_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("window_at", 6)),
  "used" INTEGER NOT NULL DEFAULT 0 CHECK ("used" BETWEEN -2147483648 AND 2147483647),
  "remaining" INTEGER NOT NULL DEFAULT 5000 CHECK ("remaining" BETWEEN -2147483648 AND 2147483647),
  "limit_count" INTEGER NOT NULL DEFAULT 5000 CHECK ("limit_count" BETWEEN -2147483648 AND 2147483647),
  "reset_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+3600 seconds')) CHECK (canopy_timestamp("reset_at", 6)),
  "retry_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("retry_at", 6)),
  "failures" INTEGER NOT NULL DEFAULT 0 CHECK ("failures" BETWEEN -2147483648 AND 2147483647),
  "last_mutation_at" TEXT CHECK ("last_mutation_at" IS NULL OR canopy_timestamp("last_mutation_at", 6)),
  CONSTRAINT github_api_budgets_resource_check CHECK (resource IN ('core', 'graphql')),
  CONSTRAINT github_api_budgets_pkey PRIMARY KEY (github_user_id, resource)
) STRICT;

CREATE TABLE github_api_slots (
  "slot" INTEGER NOT NULL CHECK ("slot" BETWEEN -2147483648 AND 2147483647),
  "github_user_id" TEXT,
  "lease_id" TEXT COLLATE NOCASE CHECK ("lease_id" IS NULL OR canopy_uuid("lease_id")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  CONSTRAINT github_api_slots_slot_check CHECK (slot IN (0, 1)),
  CONSTRAINT github_api_slots_pkey PRIMARY KEY (slot),
  CONSTRAINT github_api_slots_github_user_id_key UNIQUE (github_user_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE github_detection_jobs (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "event_seq" INTEGER NOT NULL DEFAULT 0,
  "requested" INTEGER NOT NULL DEFAULT 0,
  "next_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("next_at", 6)),
  "active_until" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("active_until", 6)),
  "lease_id" TEXT COLLATE NOCASE CHECK ("lease_id" IS NULL OR canopy_uuid("lease_id")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  "detail" TEXT NOT NULL DEFAULT '',
  "cursors" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("cursors")),
  CONSTRAINT github_detection_jobs_owner_user_id_thread_id_fkey FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_detection_jobs_pkey PRIMARY KEY (owner_user_id, thread_id)
) STRICT;

CREATE TABLE github_device_auth (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "client_binding" TEXT NOT NULL,
  "client_request_id" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'pending',
  "device_code" BLOB,
  "key_id" TEXT,
  "user_code" TEXT NOT NULL,
  "verification_uri" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL CHECK (canopy_timestamp("expires_at", 6)),
  "interval_seconds" INTEGER NOT NULL CHECK ("interval_seconds" BETWEEN -2147483648 AND 2147483647),
  "next_poll_at" TEXT NOT NULL CHECK (canopy_timestamp("next_poll_at", 6)),
  "lease_id" TEXT COLLATE NOCASE CHECK ("lease_id" IS NULL OR canopy_uuid("lease_id")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "account_id" TEXT COLLATE NOCASE CHECK ("account_id" IS NULL OR canopy_uuid("account_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT github_device_auth_check CHECK ((device_code IS NULL) = (key_id IS NULL)),
  CONSTRAINT github_device_auth_check1 CHECK (state = 'pending' OR device_code IS NULL),
  CONSTRAINT github_device_auth_check2 CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CONSTRAINT github_device_auth_interval_seconds_check CHECK (interval_seconds >= 1 AND interval_seconds <= 3600),
  CONSTRAINT github_device_auth_state_check CHECK (state IN ('pending', 'connected', 'expired', 'denied', 'cancelled', 'failed')),
  CONSTRAINT github_device_auth_verification_uri_check CHECK (verification_uri = 'https://github.com/login/device'),
  CONSTRAINT github_device_auth_owner_user_id_account_id_fkey FOREIGN KEY (owner_user_id, account_id) REFERENCES github_accounts(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_device_auth_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT github_device_auth_pkey PRIMARY KEY (id),
  CONSTRAINT github_device_auth_owner_user_id_client_binding_client_requ_key UNIQUE (owner_user_id, client_binding, client_request_id)
) STRICT;

CREATE TABLE github_git_contexts (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "context" TEXT NOT NULL CHECK (json_valid("context")),
  "observed_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("observed_at", 6)),
  CONSTRAINT github_git_contexts_owner_user_id_thread_id_fkey FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE
) STRICT;

CREATE TABLE github_installation_repositories (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "installation_id" TEXT NOT NULL,
  "repository_id" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "private" INTEGER NOT NULL CHECK ("private" IN (0, 1)),
  "permissions" TEXT NOT NULL CHECK (json_valid("permissions")),
  "verified_at" TEXT NOT NULL CHECK (canopy_timestamp("verified_at", 6)),
  CONSTRAINT github_installation_repositories_permissions_check CHECK (json_type(permissions) = 'object'),
  CONSTRAINT github_installation_repositories_repository_id_check CHECK (repository_id REGEXP '^[1-9][0-9]*$'),
  CONSTRAINT github_installation_repositor_owner_user_id_account_id_ins_fkey FOREIGN KEY (owner_user_id, account_id, installation_id) REFERENCES github_installations(owner_user_id, account_id, installation_id) ON DELETE CASCADE,
  CONSTRAINT github_installation_repositories_pkey PRIMARY KEY (owner_user_id, account_id, installation_id, repository_id)
) STRICT;

CREATE TABLE github_installations (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "installation_id" TEXT NOT NULL,
  "login" TEXT NOT NULL,
  "account_type" TEXT NOT NULL,
  "repository_selection" TEXT NOT NULL,
  "permissions" TEXT NOT NULL CHECK (json_valid("permissions")),
  "suspended" INTEGER NOT NULL CHECK ("suspended" IN (0, 1)),
  "verified_at" TEXT NOT NULL CHECK (canopy_timestamp("verified_at", 6)),
  CONSTRAINT github_installations_installation_id_check CHECK (installation_id REGEXP '^[1-9][0-9]*$'),
  CONSTRAINT github_installations_permissions_check CHECK (json_type(permissions) = 'object'),
  CONSTRAINT github_installations_repository_selection_check CHECK (repository_selection IN ('all', 'selected')),
  CONSTRAINT github_installations_owner_user_id_account_id_fkey FOREIGN KEY (owner_user_id, account_id) REFERENCES github_accounts(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_installations_pkey PRIMARY KEY (owner_user_id, account_id, installation_id)
) STRICT;

CREATE TABLE github_mutation_receipts (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "request_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("request_id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "pull_request_id" TEXT COLLATE NOCASE CHECK ("pull_request_id" IS NULL OR canopy_uuid("pull_request_id")),
  "client_binding" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "access_revision" INTEGER NOT NULL,
  "mapping_revision" INTEGER NOT NULL,
  "head_sha" TEXT NOT NULL,
  "expected_state" TEXT NOT NULL,
  "resource_id" TEXT NOT NULL DEFAULT '',
  "path" TEXT NOT NULL DEFAULT '',
  "state" TEXT NOT NULL DEFAULT 'prepared',
  "confirmation_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("confirmation_id")),
  "expires_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+60 seconds')) CHECK (canopy_timestamp("expires_at", 6)),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  "upstream_id" TEXT NOT NULL DEFAULT '',
  "detail" TEXT NOT NULL DEFAULT '',
  "viewer_viewed_state" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "parameters" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("parameters")),
  "thread_id" TEXT COLLATE NOCASE CHECK ("thread_id" IS NULL OR canopy_uuid("thread_id")),
  "repository_id" TEXT NOT NULL DEFAULT '',
  "created_pr" TEXT CHECK ("created_pr" IS NULL OR json_valid("created_pr")),
  "existing_pr" TEXT CHECK ("existing_pr" IS NULL OR json_valid("existing_pr")),
  CONSTRAINT github_mutation_receipts_state_check CHECK (state IN ('prepared', 'in_flight', 'succeeded', 'failed', 'uncertain', 'accepted')),
  CONSTRAINT github_mutation_target CHECK (pull_request_id IS NOT NULL OR action = 'create_pr' AND thread_id IS NOT NULL AND repository_id <> ''),
  CONSTRAINT github_mutation_receipts_owner_user_id_account_id_fkey FOREIGN KEY (owner_user_id, account_id) REFERENCES github_accounts(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_mutation_receipts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT github_mutation_receipts_owner_user_id_pull_request_id_fkey FOREIGN KEY (owner_user_id, pull_request_id) REFERENCES github_pull_requests(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_mutation_thread_owner FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_mutation_receipts_pkey PRIMARY KEY (owner_user_id, request_id)
) STRICT;

CREATE TABLE github_pr_cache (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "access_revision" INTEGER NOT NULL,
  "cache_key" TEXT NOT NULL,
  "payload" TEXT CHECK ("payload" IS NULL OR json_valid("payload")),
  "generation" INTEGER NOT NULL DEFAULT 0,
  "etag" TEXT NOT NULL DEFAULT '',
  "verified_at" TEXT CHECK ("verified_at" IS NULL OR canopy_timestamp("verified_at", 6)),
  "expires_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("expires_at", 6)),
  "last_read_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("last_read_at", 6)),
  "lease_id" TEXT COLLATE NOCASE CHECK ("lease_id" IS NULL OR canopy_uuid("lease_id")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  CONSTRAINT github_pr_cache_check CHECK ((lease_id IS NULL) = (lease_until IS NULL)),
  CONSTRAINT github_pr_cache_owner_user_id_account_id_fkey FOREIGN KEY (owner_user_id, account_id) REFERENCES github_accounts(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_pr_cache_pkey PRIMARY KEY (owner_user_id, account_id, access_revision, cache_key)
) STRICT;

CREATE TABLE github_pull_requests (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "host" TEXT NOT NULL DEFAULT 'github.com',
  "repository_id" TEXT NOT NULL,
  "repository_name" TEXT NOT NULL,
  "number" INTEGER NOT NULL CHECK ("number" BETWEEN -2147483648 AND 2147483647),
  "node_id" TEXT NOT NULL,
  "created_at" TEXT NOT NULL CHECK (canopy_timestamp("created_at", 6)),
  "summary" TEXT CHECK ("summary" IS NULL OR json_valid("summary")),
  "summary_account_id" TEXT COLLATE NOCASE CHECK ("summary_account_id" IS NULL OR canopy_uuid("summary_account_id")),
  "refresh_detail" TEXT NOT NULL DEFAULT '',
  "refreshed_at" TEXT CHECK ("refreshed_at" IS NULL OR canopy_timestamp("refreshed_at", 6)),
  CONSTRAINT github_pull_requests_host_check CHECK (host = 'github.com'),
  CONSTRAINT github_pull_requests_number_check CHECK (number > 0),
  CONSTRAINT github_pull_requests_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT github_pull_requests_pkey PRIMARY KEY (id),
  CONSTRAINT github_pull_requests_owner_user_id_host_repository_id_numbe_key UNIQUE (owner_user_id, host, repository_id, number),
  CONSTRAINT github_pull_requests_owner_user_id_id_key UNIQUE (owner_user_id, id)
) STRICT;

CREATE TABLE github_repository_accounts (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "repository_id" TEXT NOT NULL,
  "repository_name" TEXT NOT NULL,
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "revision" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT github_repository_accounts_owner_user_id_account_id_fkey FOREIGN KEY (owner_user_id, account_id) REFERENCES github_accounts(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT github_repository_accounts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT github_repository_accounts_pkey PRIMARY KEY (owner_user_id, repository_id)
) STRICT;

CREATE TABLE github_update_accounts (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "account_id" TEXT COLLATE NOCASE CHECK ("account_id" IS NULL OR canopy_uuid("account_id")),
  "enabled" INTEGER NOT NULL DEFAULT true CHECK ("enabled" IN (0, 1)),
  CONSTRAINT github_update_accounts_owner_user_id_account_id_fkey FOREIGN KEY (owner_user_id, account_id) REFERENCES github_accounts(owner_user_id, id),
  CONSTRAINT github_update_accounts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT github_update_accounts_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE pr_check_notes (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "watch_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("watch_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "body" TEXT NOT NULL CHECK (json_valid("body")),
  "wake" INTEGER NOT NULL CHECK ("wake" IN (0, 1)),
  "hops" INTEGER NOT NULL CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "status" TEXT NOT NULL DEFAULT 'waiting',
  "steer_id" TEXT COLLATE NOCASE CHECK ("steer_id" IS NULL OR canopy_uuid("steer_id")),
  "turn_id" TEXT COLLATE NOCASE CHECK ("turn_id" IS NULL OR canopy_uuid("turn_id")),
  "reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT pr_check_notes_hops_check CHECK (hops >= 1),
  CONSTRAINT pr_check_notes_status_check CHECK (status IN ('waiting', 'steering', 'delivered', 'cancelled')),
  CONSTRAINT pr_check_notes_steering CHECK ((status = 'steering') = (steer_id IS NOT NULL) OR status = 'delivered'),
  CONSTRAINT pr_check_notes_steer_id_fkey FOREIGN KEY (steer_id) REFERENCES turn_steers(id),
  CONSTRAINT pr_check_notes_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT pr_check_notes_turn_id_thread_id_fkey FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT pr_check_notes_watch_id_fkey FOREIGN KEY (watch_id) REFERENCES pr_check_watches(id) ON DELETE CASCADE,
  CONSTRAINT pr_check_notes_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE pr_check_watches (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "pull_request_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("pull_request_id")),
  "call_id" TEXT COLLATE NOCASE CHECK ("call_id" IS NULL OR canopy_uuid("call_id")),
  "notify_on" TEXT NOT NULL CHECK (canopy_valid_array("notify_on", 'text')),
  "hops" INTEGER NOT NULL CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "status" TEXT NOT NULL DEFAULT 'active',
  "end_reason" TEXT,
  "expires_at" TEXT CHECK ("expires_at" IS NULL OR canopy_timestamp("expires_at", 6)),
  "head_sha" TEXT NOT NULL,
  "head_seen_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("head_seen_at", 6)),
  "head_changes" INTEGER NOT NULL DEFAULT 0 CHECK ("head_changes" BETWEEN -32768 AND 32767),
  "head_changed" INTEGER NOT NULL DEFAULT false CHECK ("head_changed" IN (0, 1)),
  "seen" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("seen")),
  "settled" INTEGER NOT NULL DEFAULT false CHECK ("settled" IN (0, 1)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "ended_at" TEXT CHECK ("ended_at" IS NULL OR canopy_timestamp("ended_at", 6)),
  "conflicting" INTEGER NOT NULL DEFAULT false CHECK ("conflicting" IN (0, 1)),
  CONSTRAINT pr_check_watch_origin CHECK ((call_id IS NULL) = (expires_at IS NULL)),
  CONSTRAINT pr_check_watches_ended CHECK ((status = 'ended') = (ended_at IS NOT NULL AND end_reason IS NOT NULL)),
  CONSTRAINT pr_check_watches_hops_check CHECK (hops >= 1),
  CONSTRAINT pr_check_watches_notify_on_check CHECK (canopy_array_cardinality(notify_on) >= 1 AND canopy_array_cardinality(notify_on) <= 3 AND canopy_array_subset(notify_on, '["failure", "complete", "each"]')),
  CONSTRAINT pr_check_watches_status_check CHECK (status IN ('active', 'ended')),
  CONSTRAINT pr_check_watches_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT pr_check_watches_owner_user_id_pull_request_id_fkey FOREIGN KEY (owner_user_id, pull_request_id) REFERENCES github_pull_requests(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT pr_check_watches_owner_user_id_thread_id_fkey FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT pr_check_watches_pkey PRIMARY KEY (id),
  CONSTRAINT pr_check_watches_call_id_key UNIQUE (call_id)
) STRICT;
