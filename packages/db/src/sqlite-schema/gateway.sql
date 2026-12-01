CREATE TABLE attachments (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "sha256" TEXT NOT NULL,
  "thumb_sha256" TEXT,
  "name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "width" INTEGER CHECK ("width" IS NULL OR "width" BETWEEN -2147483648 AND 2147483647),
  "height" INTEGER CHECK ("height" IS NULL OR "height" BETWEEN -2147483648 AND 2147483647),
  "thread_id" TEXT COLLATE NOCASE CHECK ("thread_id" IS NULL OR canopy_uuid("thread_id")),
  "turn_id" TEXT COLLATE NOCASE CHECK ("turn_id" IS NULL OR canopy_uuid("turn_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "bot_id" TEXT COLLATE NOCASE CHECK ("bot_id" IS NULL OR canopy_uuid("bot_id")),
  "bot_turn_id" TEXT COLLATE NOCASE CHECK ("bot_turn_id" IS NULL OR canopy_uuid("bot_turn_id")),
  "duration_ms" INTEGER,
  "slack_file_id" TEXT,
  CONSTRAINT attachments_bot_bound_together CHECK ((bot_id IS NULL) = (bot_turn_id IS NULL)),
  CONSTRAINT attachments_bound_together CHECK ((thread_id IS NULL) = (turn_id IS NULL)),
  CONSTRAINT attachments_duration_ms_check CHECK (duration_ms > 0 AND duration_ms <= 4294967295),
  CONSTRAINT attachments_height_check CHECK (height > 0),
  CONSTRAINT attachments_kind_check CHECK (kind IN ('image', 'video', 'file')),
  CONSTRAINT attachments_name_check CHECK (length(name) >= 1 AND length(name) <= 255 AND name NOT REGEXP '[/\\\x00-\x1f\x7f-\x9f]' AND (name NOT IN ('.', '..'))),
  CONSTRAINT attachments_one_conversation CHECK (thread_id IS NULL OR bot_id IS NULL),
  CONSTRAINT attachments_size_bytes_check CHECK (size_bytes >= 0),
  CONSTRAINT attachments_width_check CHECK (width > 0),
  CONSTRAINT attachments_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT attachments_bot_turn_id_fkey FOREIGN KEY (bot_turn_id) REFERENCES bot_turns(id),
  CONSTRAINT attachments_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT attachments_sha256_fkey FOREIGN KEY (sha256) REFERENCES blobs(sha256),
  CONSTRAINT attachments_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id),
  CONSTRAINT attachments_thumb_sha256_fkey FOREIGN KEY (thumb_sha256) REFERENCES blobs(sha256),
  CONSTRAINT attachments_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES turns(id),
  CONSTRAINT attachments_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE audit_log (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "actor_user_id" TEXT COLLATE NOCASE CHECK ("actor_user_id" IS NULL OR canopy_uuid("actor_user_id")),
  "action" TEXT NOT NULL,
  "target_type" TEXT NOT NULL,
  "target_id" TEXT COLLATE NOCASE CHECK ("target_id" IS NULL OR canopy_uuid("target_id")),
  "details" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("details")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT audit_log_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id),
  CONSTRAINT audit_log_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE background_task_notes (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "item_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'waiting',
  "wake" INTEGER NOT NULL CHECK ("wake" IN (0, 1)),
  "harness_wakes" INTEGER NOT NULL DEFAULT false CHECK ("harness_wakes" IN (0, 1)),
  "ended_at" TEXT NOT NULL CHECK (canopy_timestamp("ended_at", 6)),
  "hops" INTEGER NOT NULL CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "turn_id" TEXT COLLATE NOCASE CHECK ("turn_id" IS NULL OR canopy_uuid("turn_id")),
  "steer_id" TEXT COLLATE NOCASE CHECK ("steer_id" IS NULL OR canopy_uuid("steer_id")),
  "reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT background_task_notes_hops_check CHECK (hops >= 1),
  CONSTRAINT background_task_notes_status_check CHECK (status IN ('waiting', 'steering', 'delivered', 'harness', 'cancelled')),
  CONSTRAINT background_task_notes_steering CHECK ((status = 'steering') = (steer_id IS NOT NULL) OR status = 'delivered'),
  CONSTRAINT background_task_notes_steer_id_fkey FOREIGN KEY (steer_id) REFERENCES turn_steers(id),
  CONSTRAINT background_task_notes_thread_id_item_id_fkey FOREIGN KEY (thread_id, item_id) REFERENCES thread_items(thread_id, item_id),
  CONSTRAINT background_task_notes_turn_id_thread_id_fkey FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT background_task_notes_pkey PRIMARY KEY (thread_id, item_id)
) STRICT;

CREATE TABLE blobs (
  "sha256" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "mime_type" TEXT NOT NULL DEFAULT 'application/octet-stream',
  "data" BLOB,
  "storage_url" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "retention_exempt" INTEGER NOT NULL DEFAULT false CHECK ("retention_exempt" IN (0, 1)),
  "legacy_retention_until" TEXT CHECK ("legacy_retention_until" IS NULL OR canopy_timestamp("legacy_retention_until", 6)),
  CONSTRAINT blobs_one_location CHECK ((data IS NULL) <> (storage_url IS NULL)),
  CONSTRAINT blobs_sha256_check CHECK (sha256 REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT blobs_size_bytes_check CHECK (size_bytes >= 0),
  CONSTRAINT blobs_pkey PRIMARY KEY (sha256)
) STRICT;

CREATE TABLE checkout_heads (
  "workspace_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("workspace_id")),
  "branch" TEXT NOT NULL DEFAULT '',
  "detached_commit" TEXT NOT NULL DEFAULT '',
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  CONSTRAINT checkout_heads_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES project_workspaces(id) ON DELETE CASCADE,
  CONSTRAINT checkout_heads_pkey PRIMARY KEY (workspace_id)
) STRICT;

CREATE TABLE composer_draft_attachments (
  "draft_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("draft_id")),
  "attachment_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("attachment_id")),
  CONSTRAINT composer_draft_attachments_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES attachments(id),
  CONSTRAINT composer_draft_attachments_draft_id_fkey FOREIGN KEY (draft_id) REFERENCES composer_drafts(id) ON DELETE CASCADE,
  CONSTRAINT composer_draft_attachments_pkey PRIMARY KEY (draft_id, attachment_id)
) STRICT;

CREATE TABLE composer_draft_clock (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT composer_draft_clock_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT composer_draft_clock_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE composer_draft_moves (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "draft_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("draft_id")),
  "source_device_id" TEXT NOT NULL,
  "source_revision" INTEGER NOT NULL,
  "device_name" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+30 days')) CHECK (canopy_timestamp("expires_at", 6)),
  CONSTRAINT composer_draft_moves_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT composer_draft_moves_pkey PRIMARY KEY (owner_user_id, draft_id, source_device_id)
) STRICT;

CREATE TABLE composer_drafts (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "device_id" TEXT NOT NULL,
  "target_key" TEXT NOT NULL,
  "thread_id" TEXT COLLATE NOCASE CHECK ("thread_id" IS NULL OR canopy_uuid("thread_id")),
  "target_thread_ref" TEXT NOT NULL DEFAULT '',
  "payload" BLOB NOT NULL,
  "revision" INTEGER NOT NULL,
  "mutation_id" TEXT NOT NULL,
  "taken_by" TEXT,
  "claim_id" TEXT,
  "sending_request_id" TEXT,
  "sent" INTEGER NOT NULL DEFAULT false CHECK ("sent" IN (0, 1)),
  "send_result" BLOB,
  "send_kind" TEXT,
  "send_request" BLOB,
  "delivery_request_id" TEXT,
  "send_attempt_id" TEXT COLLATE NOCASE CHECK ("send_attempt_id" IS NULL OR canopy_uuid("send_attempt_id")),
  "send_active_until" TEXT CHECK ("send_active_until" IS NULL OR canopy_timestamp("send_active_until", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "expires_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+30 days')) CHECK (canopy_timestamp("expires_at", 6)),
  "sandbox_profile_selected" INTEGER NOT NULL DEFAULT false CHECK ("sandbox_profile_selected" IN (0, 1)),
  CONSTRAINT composer_drafts_device_id_check CHECK (length(device_id) >= 1 AND length(device_id) <= 200),
  CONSTRAINT composer_drafts_mutation_id_check CHECK (length(mutation_id) >= 1 AND length(mutation_id) <= 200),
  CONSTRAINT composer_drafts_payload_check CHECK (octet_length(payload) <= 524288),
  CONSTRAINT composer_drafts_revision_check CHECK (revision > 0),
  CONSTRAINT composer_drafts_target_key_check CHECK (length(target_key) >= 1 AND length(target_key) <= 1000),
  CONSTRAINT composer_drafts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT composer_drafts_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT composer_drafts_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE database_maintenance (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "next_run_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("next_run_at", 6)),
  CONSTRAINT database_maintenance_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT database_maintenance_pkey PRIMARY KEY (owner_user_id)
) STRICT;
