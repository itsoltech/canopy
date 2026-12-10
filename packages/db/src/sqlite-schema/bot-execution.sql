CREATE TABLE bot_started_threads (
  "thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("thread_id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "use_bot_rules" INTEGER NOT NULL DEFAULT false CHECK ("use_bot_rules" IN (0, 1)),
  CONSTRAINT bot_started_threads_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE,
  CONSTRAINT bot_started_threads_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT bot_started_threads_pkey PRIMARY KEY (thread_id)
) STRICT;

CREATE TABLE bot_thread_question_deliveries (
  "call_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("call_id")),
  "request_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("request_id")),
  CONSTRAINT bot_thread_question_deliveries_call_id_fkey FOREIGN KEY (call_id) REFERENCES bot_thread_watches(call_id) ON DELETE CASCADE,
  CONSTRAINT bot_thread_question_deliveries_request_id_fkey FOREIGN KEY (request_id) REFERENCES interaction_requests(id) ON DELETE CASCADE,
  CONSTRAINT bot_thread_question_deliveries_pkey PRIMARY KEY (call_id, request_id)
) STRICT;

CREATE TABLE bot_thread_watches (
  "call_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("call_id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "target_thread_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("target_thread_id")),
  "target_turn_id" TEXT COLLATE NOCASE CHECK ("target_turn_id" IS NULL OR canopy_uuid("target_turn_id")),
  "target_steer_id" TEXT COLLATE NOCASE CHECK ("target_steer_id" IS NULL OR canopy_uuid("target_steer_id")),
  "hops" INTEGER NOT NULL CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "delivered" INTEGER NOT NULL DEFAULT false CHECK ("delivered" IN (0, 1)),
  "continuation_checked_seq" INTEGER,
  "continuation_check_at" TEXT CHECK ("continuation_check_at" IS NULL OR canopy_timestamp("continuation_check_at", 6)),
  CONSTRAINT bot_thread_watches_hops_check CHECK (hops >= 1),
  CONSTRAINT bot_thread_watches_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_thread_watches_call_id_fkey FOREIGN KEY (call_id) REFERENCES bot_tool_calls(id),
  CONSTRAINT bot_thread_watches_target_steer_id_fkey FOREIGN KEY (target_steer_id) REFERENCES turn_steers(id),
  CONSTRAINT bot_thread_watches_target_thread_id_fkey FOREIGN KEY (target_thread_id) REFERENCES threads(id),
  CONSTRAINT bot_thread_watches_target_turn_id_fkey FOREIGN KEY (target_turn_id) REFERENCES turns(id),
  CONSTRAINT bot_thread_watches_pkey PRIMARY KEY (call_id)
) STRICT;

CREATE TABLE bot_tool_calls (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "call_key" TEXT NOT NULL,
  "tool" TEXT NOT NULL CHECK (json_valid("tool")),
  "arguments" TEXT NOT NULL CHECK (json_valid("arguments")),
  "status" TEXT NOT NULL DEFAULT 'pending',
  "result" TEXT CHECK ("result" IS NULL OR json_valid("result")),
  "linked_remote" INTEGER NOT NULL DEFAULT false CHECK ("linked_remote" IN (0, 1)),
  CONSTRAINT bot_tool_calls_status_check CHECK (status IN ('pending', 'running', 'completed', 'interrupted')),
  CONSTRAINT bot_tool_calls_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_tool_calls_pkey PRIMARY KEY (id),
  CONSTRAINT bot_tool_calls_turn_id_call_key_key UNIQUE (turn_id, call_key)
) STRICT;

CREATE TABLE bot_trigger_batches (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "trigger_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("trigger_id")),
  "revision" INTEGER NOT NULL CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "status" TEXT NOT NULL DEFAULT 'open',
  "opened_at" TEXT NOT NULL CHECK (canopy_timestamp("opened_at", 6)),
  "matched" INTEGER NOT NULL DEFAULT 0 CHECK ("matched" BETWEEN -2147483648 AND 2147483647),
  "events" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("events")),
  "hops" INTEGER NOT NULL DEFAULT 0 CHECK ("hops" BETWEEN -32768 AND 32767),
  "turn_id" TEXT COLLATE NOCASE CHECK ("turn_id" IS NULL OR canopy_uuid("turn_id")),
  "snapshot" TEXT CHECK ("snapshot" IS NULL OR json_valid("snapshot")),
  "reason" TEXT NOT NULL DEFAULT '',
  "closed_at" TEXT CHECK ("closed_at" IS NULL OR canopy_timestamp("closed_at", 6)),
  "check_after" TEXT CHECK ("check_after" IS NULL OR canopy_timestamp("check_after", 6)),
  CONSTRAINT bot_trigger_batches_check CHECK ((status = 'open') = (closed_at IS NULL)),
  CONSTRAINT bot_trigger_batches_hops_check CHECK (hops >= 0),
  CONSTRAINT bot_trigger_batches_matched_check CHECK (matched >= 0),
  CONSTRAINT bot_trigger_batches_status_check CHECK (status IN ('open', 'delivered', 'dropped')),
  CONSTRAINT bot_trigger_batches_trigger_id_fkey FOREIGN KEY (trigger_id) REFERENCES bot_routines(id) ON DELETE CASCADE,
  CONSTRAINT bot_trigger_batches_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_trigger_batches_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bot_trigger_events (
  "id" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "event" TEXT NOT NULL,
  "occurrence" TEXT NOT NULL,
  "facts" TEXT NOT NULL CHECK (json_valid("facts")),
  "context" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("context")),
  "candidates" TEXT NOT NULL CHECK (json_valid("candidates")),
  "hops" INTEGER NOT NULL DEFAULT 0 CHECK ("hops" BETWEEN -32768 AND 32767),
  "generation" INTEGER NOT NULL DEFAULT 0,
  "held_until" TEXT CHECK ("held_until" IS NULL OR canopy_timestamp("held_until", 6)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT bot_trigger_events_hops_check CHECK (hops >= 0),
  CONSTRAINT bot_trigger_events_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT bot_trigger_events_pkey PRIMARY KEY (id),
  CONSTRAINT bot_trigger_events_owner_user_id_event_occurrence_key UNIQUE (owner_user_id, event, occurrence)
) STRICT;

CREATE TABLE bot_trigger_generations (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "generation" INTEGER NOT NULL,
  CONSTRAINT bot_trigger_generations_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT bot_trigger_generations_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE bot_trigger_receipts (
  "trigger_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("trigger_id")),
  "revision" INTEGER NOT NULL CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "key" TEXT NOT NULL,
  "expires_at" TEXT CHECK ("expires_at" IS NULL OR canopy_timestamp("expires_at", 6)),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT bot_trigger_receipts_trigger_id_fkey FOREIGN KEY (trigger_id) REFERENCES bot_routines(id) ON DELETE CASCADE,
  CONSTRAINT bot_trigger_receipts_pkey PRIMARY KEY (trigger_id, revision, key)
) STRICT;

CREATE TABLE bot_trigger_scopes (
  "trigger_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("trigger_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "event" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "ref_id" TEXT NOT NULL,
  CONSTRAINT bot_trigger_scopes_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT bot_trigger_scopes_trigger_id_fkey FOREIGN KEY (trigger_id) REFERENCES bot_routines(id) ON DELETE CASCADE,
  CONSTRAINT bot_trigger_scopes_pkey PRIMARY KEY (trigger_id, kind, ref_id)
) STRICT;

CREATE TABLE bot_turns (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "client_request_id" TEXT NOT NULL,
  "input" TEXT NOT NULL,
  "hops" INTEGER NOT NULL DEFAULT 0 CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "status" TEXT NOT NULL DEFAULT 'queued',
  "checkpoint" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("checkpoint")),
  "lease_token" TEXT COLLATE NOCASE CHECK ("lease_token" IS NULL OR canopy_uuid("lease_token")),
  "lease_until" TEXT CHECK ("lease_until" IS NULL OR canopy_timestamp("lease_until", 6)),
  "reply_to_bot_id" TEXT COLLATE NOCASE CHECK ("reply_to_bot_id" IS NULL OR canopy_uuid("reply_to_bot_id")),
  "exchange_id" TEXT COLLATE NOCASE CHECK ("exchange_id" IS NULL OR canopy_uuid("exchange_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "finished_at" TEXT CHECK ("finished_at" IS NULL OR canopy_timestamp("finished_at", 6)),
  "routine_id" TEXT COLLATE NOCASE CHECK ("routine_id" IS NULL OR canopy_uuid("routine_id")),
  "routine_title" TEXT NOT NULL DEFAULT '',
  "handoff_configuration" TEXT CHECK ("handoff_configuration" IS NULL OR json_valid("handoff_configuration")),
  "handoff_instance_label" TEXT,
  "handoff_deadline" TEXT CHECK ("handoff_deadline" IS NULL OR canopy_timestamp("handoff_deadline", 6)),
  "remote_recipient_ref" TEXT,
  "conversation_id" TEXT COLLATE NOCASE CHECK ("conversation_id" IS NULL OR canopy_uuid("conversation_id")),
  "steer_target_id" TEXT COLLATE NOCASE CHECK ("steer_target_id" IS NULL OR canopy_uuid("steer_target_id")),
  "reaction_input" INTEGER NOT NULL DEFAULT false CHECK ("reaction_input" IN (0, 1)),
  "slack_context_epoch" INTEGER,
  "slack_context_sources" TEXT CHECK ("slack_context_sources" IS NULL OR canopy_valid_array("slack_context_sources", 'text')),
  "resume_approval_id" TEXT COLLATE NOCASE CHECK ("resume_approval_id" IS NULL OR canopy_uuid("resume_approval_id")),
  CONSTRAINT bot_turns_hidden_origin CHECK (handoff_configuration IS NULL OR routine_id IS NULL AND reply_to_bot_id IS NULL),
  CONSTRAINT bot_turns_hops_check CHECK (hops >= 0),
  CONSTRAINT bot_turns_status_check CHECK (status IN ('queued', 'running', 'waiting', 'completed', 'failed', 'interrupted')),
  CONSTRAINT bot_turns_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_turns_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES bot_channel_conversations(id),
  CONSTRAINT bot_turns_reply_to_bot_id_fkey FOREIGN KEY (reply_to_bot_id) REFERENCES bots(id),
  CONSTRAINT bot_turns_resume_approval_id_fkey FOREIGN KEY (resume_approval_id) REFERENCES bot_approvals(id),
  CONSTRAINT bot_turns_routine_id_fkey FOREIGN KEY (routine_id) REFERENCES bot_routines(id),
  CONSTRAINT bot_turns_steer_target_id_fkey FOREIGN KEY (steer_target_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_turns_pkey PRIMARY KEY (id),
  CONSTRAINT bot_turns_bot_id_client_request_id_key UNIQUE (bot_id, client_request_id)
) STRICT;

CREATE TABLE bot_view_changes (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "revision" INTEGER NOT NULL,
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "kind" TEXT NOT NULL,
  "entity_id" TEXT COLLATE NOCASE CHECK ("entity_id" IS NULL OR canopy_uuid("entity_id")),
  CONSTRAINT bot_view_changes_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT bot_view_changes_pkey PRIMARY KEY (owner_user_id, revision)
) STRICT;

CREATE TABLE bot_view_clock (
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "epoch" TEXT COLLATE NOCASE NOT NULL DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid("epoch")),
  "revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT bot_view_clock_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT bot_view_clock_pkey PRIMARY KEY (owner_user_id)
) STRICT;

CREATE TABLE bot_wakeups (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "prompt" TEXT NOT NULL,
  "run_at" TEXT NOT NULL CHECK (canopy_timestamp("run_at", 6)),
  "hops" INTEGER NOT NULL CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "cancelled" INTEGER NOT NULL DEFAULT false CHECK ("cancelled" IN (0, 1)),
  "delivered" INTEGER NOT NULL DEFAULT false CHECK ("delivered" IN (0, 1)),
  CONSTRAINT bot_wakeups_hops_check CHECK (hops >= 1),
  CONSTRAINT bot_wakeups_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_wakeups_id_fkey FOREIGN KEY (id) REFERENCES bot_tool_calls(id),
  CONSTRAINT bot_wakeups_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bots (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "client_request_id" TEXT NOT NULL,
  "configuration" TEXT NOT NULL CHECK (json_valid("configuration")),
  "provider" TEXT NOT NULL,
  "provider_instance" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "status_line" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "deleted_at" TEXT CHECK ("deleted_at" IS NULL OR canopy_timestamp("deleted_at", 6)),
  "archived_at" TEXT CHECK ("archived_at" IS NULL OR canopy_timestamp("archived_at", 6)),
  "last_read_seq" INTEGER NOT NULL DEFAULT 0,
  "created_by_bot_id" TEXT COLLATE NOCASE CHECK ("created_by_bot_id" IS NULL OR canopy_uuid("created_by_bot_id")),
  "created_by_bot_name" TEXT NOT NULL DEFAULT '',
  "moved_to" TEXT,
  "move_notes" TEXT CHECK ("move_notes" IS NULL OR json_valid("move_notes")),
  CONSTRAINT bots_last_read_seq_check CHECK (last_read_seq >= 0),
  CONSTRAINT bots_provider_check CHECK (provider IN ('claude', 'codex', 'grok')),
  CONSTRAINT bots_created_by_bot_id_fkey FOREIGN KEY (created_by_bot_id) REFERENCES bots(id),
  CONSTRAINT bots_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT bots_pkey PRIMARY KEY (id),
  CONSTRAINT bots_owner_user_id_client_request_id_key UNIQUE (owner_user_id, client_request_id)
) STRICT;
