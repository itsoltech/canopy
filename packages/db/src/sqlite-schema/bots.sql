CREATE TABLE bot_approval_rules (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "kind" TEXT NOT NULL,
  "target_id" TEXT NOT NULL DEFAULT '',
  "tool_name" TEXT NOT NULL DEFAULT '',
  "label" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "revoked_at" TEXT CHECK ("revoked_at" IS NULL OR canopy_timestamp("revoked_at", 6)),
  CONSTRAINT bot_approval_rules_source_check CHECK (source = 'approval_card'),
  CONSTRAINT bot_approval_rules_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE,
  CONSTRAINT bot_approval_rules_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT bot_approval_rules_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bot_approvals (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "kind" TEXT NOT NULL,
  "prompt" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "answer" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "answered_at" TEXT CHECK ("answered_at" IS NULL OR canopy_timestamp("answered_at", 6)),
  "proposed_bot" TEXT CHECK ("proposed_bot" IS NULL OR json_valid("proposed_bot")),
  "expires_at" TEXT CHECK ("expires_at" IS NULL OR canopy_timestamp("expires_at", 6)),
  "rule_options" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("rule_options")),
  "allowed_by_rule" TEXT CHECK ("allowed_by_rule" IS NULL OR json_valid("allowed_by_rule")),
  "restricted_thread_id" TEXT COLLATE NOCASE CHECK ("restricted_thread_id" IS NULL OR canopy_uuid("restricted_thread_id")),
  "parked" INTEGER NOT NULL DEFAULT false CHECK ("parked" IN (0, 1)),
  "note" TEXT NOT NULL DEFAULT '',
  CONSTRAINT bot_approvals_kind_check CHECK (kind IN ('approval', 'question')),
  CONSTRAINT bot_approvals_note_check CHECK (length(note) <= 4000),
  CONSTRAINT bot_approvals_status_check CHECK (status IN ('pending', 'approved', 'discarded', 'expired')),
  CONSTRAINT bot_approvals_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_approvals_id_fkey FOREIGN KEY (id) REFERENCES bot_tool_calls(id),
  CONSTRAINT bot_approvals_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_approvals_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bot_channel_conversations (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "route_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("route_id")),
  "channel_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "open_until" TEXT NOT NULL CHECK (canopy_timestamp("open_until", 6)),
  "root_author_id" TEXT,
  "first_received_at" TEXT CHECK ("first_received_at" IS NULL OR canopy_timestamp("first_received_at", 6)),
  "last_received_at" TEXT CHECK ("last_received_at" IS NULL OR canopy_timestamp("last_received_at", 6)),
  "last_dispatched_at" TEXT CHECK ("last_dispatched_at" IS NULL OR canopy_timestamp("last_dispatched_at", 6)),
  "direct" INTEGER NOT NULL DEFAULT false CHECK ("direct" IN (0, 1)),
  CONSTRAINT bot_channel_conversations_route_id_fkey FOREIGN KEY (route_id) REFERENCES bot_channel_routes(id),
  CONSTRAINT bot_channel_conversations_pkey PRIMARY KEY (id),
  CONSTRAINT bot_channel_conversations_route_id_channel_id_thread_id_key UNIQUE (route_id, channel_id, thread_id)
) STRICT;

CREATE TABLE bot_channel_inputs (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "conversation_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("conversation_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "text" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  CONSTRAINT bot_channel_inputs_status_check CHECK (status IN ('attempted', 'applied', 'dropped', 'unconfirmed')),
  CONSTRAINT bot_channel_inputs_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES bot_channel_conversations(id),
  CONSTRAINT bot_channel_inputs_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_channel_inputs_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bot_channel_messages (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "conversation_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("conversation_id")),
  "message_id" TEXT NOT NULL,
  "source_message_id" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "provider_timestamp" TEXT NOT NULL,
  "received_at" TEXT NOT NULL CHECK (canopy_timestamp("received_at", 6)),
  "deleted" INTEGER NOT NULL DEFAULT false CHECK ("deleted" IN (0, 1)),
  "state" TEXT NOT NULL DEFAULT 'buffered',
  "input_id" TEXT COLLATE NOCASE CHECK ("input_id" IS NULL OR canopy_uuid("input_id")),
  "slack_file_ids" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("slack_file_ids", 'text')),
  "source_edited" INTEGER NOT NULL DEFAULT false CHECK ("source_edited" IN (0, 1)),
  CONSTRAINT bot_channel_messages_state_check CHECK (state IN ('buffered', 'attempted', 'consumed')),
  CONSTRAINT bot_channel_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES bot_channel_conversations(id),
  CONSTRAINT bot_channel_messages_conversation_id_message_id_key UNIQUE (conversation_id, message_id)
) STRICT;

CREATE TABLE bot_channel_routes (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "account_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("account_id")),
  "channel_ids" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("channel_ids", 'text')),
  "user_ids" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("user_ids", 'text')),
  "direct_messages" INTEGER NOT NULL DEFAULT false CHECK ("direct_messages" IN (0, 1)),
  "mentions" INTEGER NOT NULL DEFAULT true CHECK ("mentions" IN (0, 1)),
  "observe" INTEGER NOT NULL DEFAULT false CHECK ("observe" IN (0, 1)),
  "delivery" TEXT NOT NULL DEFAULT 'reply',
  "instructions" TEXT NOT NULL DEFAULT '',
  "deleted_at" TEXT CHECK ("deleted_at" IS NULL OR canopy_timestamp("deleted_at", 6)),
  "channel_context" INTEGER NOT NULL DEFAULT true CHECK ("channel_context" IN (0, 1)),
  CONSTRAINT bot_channel_routes_delivery_check CHECK (delivery IN ('reply', 'notify')),
  CONSTRAINT bot_channel_routes_account_id_owner_user_id_fkey FOREIGN KEY (account_id, owner_user_id) REFERENCES messenger_accounts(id, owner_user_id),
  CONSTRAINT bot_channel_routes_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_channel_routes_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT bot_channel_routes_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bot_composer_drafts (
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "payload" BLOB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "attachment_ids" TEXT CHECK ("attachment_ids" IS NULL OR canopy_valid_array("attachment_ids", 'uuid')),
  "attachment_index_retry_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("attachment_index_retry_at", 6)),
  CONSTRAINT bot_composer_drafts_revision_check CHECK (revision >= 0),
  CONSTRAINT bot_composer_drafts_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE,
  CONSTRAINT bot_composer_drafts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT bot_composer_drafts_pkey PRIMARY KEY (bot_id)
) STRICT;

CREATE TABLE bot_handoff_notes (
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "model" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "fallback_reason" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT bot_handoff_notes_note_check CHECK (length(note) >= 1 AND length(note) <= 32000),
  CONSTRAINT bot_handoff_notes_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_handoff_notes_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_handoff_notes_pkey PRIMARY KEY (turn_id)
) STRICT;

CREATE TABLE bot_harness_cursors (
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "journal_id" TEXT NOT NULL,
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "last_seq" INTEGER NOT NULL,
  CONSTRAINT bot_harness_cursors_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_harness_cursors_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT bot_harness_cursors_pkey PRIMARY KEY (worker_id, journal_id, bot_id)
) STRICT;

CREATE TABLE bot_harness_events (
  "event_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("event_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "journal_id" TEXT NOT NULL,
  "journal_seq" INTEGER NOT NULL,
  "payload" BLOB NOT NULL,
  CONSTRAINT bot_harness_events_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_harness_turns(turn_id),
  CONSTRAINT bot_harness_events_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT bot_harness_events_pkey PRIMARY KEY (event_id)
) STRICT;

CREATE TABLE bot_harness_turns (
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "worker_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("worker_id")),
  "command_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("command_id")),
  "text" TEXT NOT NULL DEFAULT '',
  "outcome" INTEGER CHECK ("outcome" IS NULL OR "outcome" BETWEEN -2147483648 AND 2147483647),
  "source" INTEGER NOT NULL DEFAULT 0 CHECK ("source" BETWEEN -2147483648 AND 2147483647),
  "reason" TEXT NOT NULL DEFAULT '',
  "error_code" TEXT NOT NULL DEFAULT '',
  "items" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("items")),
  "error_class" TEXT NOT NULL DEFAULT '',
  "finished_at" TEXT CHECK ("finished_at" IS NULL OR canopy_timestamp("finished_at", 6)),
  "events_pruned_at" TEXT CHECK ("events_pruned_at" IS NULL OR canopy_timestamp("events_pruned_at", 6)),
  "started_journal_id" TEXT,
  CONSTRAINT bot_harness_turns_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_harness_turns_command_id_fkey FOREIGN KEY (command_id) REFERENCES worker_commands(id),
  CONSTRAINT bot_harness_turns_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_harness_turns_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id),
  CONSTRAINT bot_harness_turns_pkey PRIMARY KEY (turn_id),
  CONSTRAINT bot_harness_turns_command_id_key UNIQUE (command_id)
) STRICT;

CREATE TABLE bot_mcp_connections (
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "server_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("server_id")),
  CONSTRAINT bot_mcp_connections_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_mcp_connections_server_id_fkey FOREIGN KEY (server_id) REFERENCES bot_mcp_servers(id) ON DELETE CASCADE,
  CONSTRAINT bot_mcp_connections_pkey PRIMARY KEY (bot_id, server_id)
) STRICT;

CREATE TABLE bot_mcp_servers (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "owner_user_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("owner_user_id")),
  "name" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "transport" TEXT NOT NULL,
  "enabled" INTEGER NOT NULL DEFAULT true CHECK ("enabled" IN (0, 1)),
  "headers" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("headers")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  CONSTRAINT bot_mcp_servers_transport_check CHECK (transport IN ('http', 'sse')),
  CONSTRAINT bot_mcp_servers_url_check CHECK (url REGEXP '^https?://'),
  CONSTRAINT bot_mcp_servers_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id),
  CONSTRAINT bot_mcp_servers_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bot_messages (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "seq" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "turn_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("turn_id")),
  "message_key" TEXT NOT NULL,
  "sender_id" TEXT NOT NULL,
  "recipient_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'message',
  "text" TEXT NOT NULL,
  "exchange_id" TEXT COLLATE NOCASE CHECK ("exchange_id" IS NULL OR canopy_uuid("exchange_id")),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "mentions" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("mentions")),
  "quotes" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("quotes")),
  "error_code" TEXT NOT NULL DEFAULT '',
  "error_source" TEXT NOT NULL DEFAULT '',
  "attachments" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("attachments")),
  "reactions" TEXT NOT NULL DEFAULT '[]' CHECK (canopy_valid_array("reactions", 'text')),
  CONSTRAINT bot_messages_kind_check CHECK (kind IN ('message', 'event')),
  CONSTRAINT bot_messages_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_messages_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES bot_turns(id),
  CONSTRAINT bot_messages_pkey UNIQUE (id),
  CONSTRAINT bot_messages_turn_id_message_key_key UNIQUE (turn_id, message_key)
) STRICT;

CREATE TABLE bot_routines (
  "id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("id")),
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "title" TEXT NOT NULL,
  "instructions" TEXT NOT NULL,
  "cron" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "schedule_text" TEXT NOT NULL,
  "enabled" INTEGER NOT NULL DEFAULT true CHECK ("enabled" IN (0, 1)),
  "hops" INTEGER NOT NULL CHECK ("hops" BETWEEN -2147483648 AND 2147483647),
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("created_at", 6)),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("updated_at", 6)),
  "deleted_at" TEXT CHECK ("deleted_at" IS NULL OR canopy_timestamp("deleted_at", 6)),
  "last_run_at" TEXT CHECK ("last_run_at" IS NULL OR canopy_timestamp("last_run_at", 6)),
  "next_run_at" TEXT CHECK ("next_run_at" IS NULL OR canopy_timestamp("next_run_at", 6)),
  "last_outcome" TEXT NOT NULL DEFAULT '',
  "run_count" INTEGER NOT NULL DEFAULT 0 CHECK ("run_count" BETWEEN -2147483648 AND 2147483647),
  "kind" TEXT NOT NULL DEFAULT 'routine',
  "event" TEXT,
  "filter" TEXT CHECK ("filter" IS NULL OR json_valid("filter")),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  "revised_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp("revised_at", 6)),
  "auto_paused" INTEGER NOT NULL DEFAULT false CHECK ("auto_paused" IN (0, 1)),
  "limit_hits" INTEGER NOT NULL DEFAULT 0 CHECK ("limit_hits" BETWEEN -32768 AND 32767),
  "limit_hour" TEXT CHECK ("limit_hour" IS NULL OR canopy_timestamp("limit_hour", 6)),
  CONSTRAINT bot_routines_hops_check CHECK (hops >= 1),
  CONSTRAINT bot_routines_instructions_check CHECK (length(instructions) >= 1 AND length(instructions) <= 32000),
  CONSTRAINT bot_routines_kind_check CHECK (kind IN ('routine', 'trigger')),
  CONSTRAINT bot_routines_limit_hits_check CHECK (limit_hits >= 0),
  CONSTRAINT bot_routines_revision_check CHECK (revision > 0),
  CONSTRAINT bot_routines_run_count_check CHECK (run_count >= 0),
  CONSTRAINT bot_routines_schedule CHECK (kind = 'trigger' OR cron IS NOT NULL AND (NOT enabled OR deleted_at IS NOT NULL OR next_run_at IS NOT NULL)),
  CONSTRAINT bot_routines_title_check CHECK (length(title) >= 1 AND length(title) <= 120),
  CONSTRAINT bot_routines_trigger CHECK ((kind = 'trigger') = (event IS NOT NULL AND filter IS NOT NULL)),
  CONSTRAINT bot_routines_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id),
  CONSTRAINT bot_routines_pkey PRIMARY KEY (id)
) STRICT;

CREATE TABLE bot_skills (
  "bot_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("bot_id")),
  "name" TEXT NOT NULL,
  "description" TEXT,
  "instructions" TEXT,
  "revision" INTEGER NOT NULL CHECK ("revision" BETWEEN -2147483648 AND 2147483647),
  CONSTRAINT bot_skills_check CHECK ((description IS NULL) = (instructions IS NULL)),
  CONSTRAINT bot_skills_description_check CHECK (length(description) >= 1 AND length(description) <= 256),
  CONSTRAINT bot_skills_instructions_check CHECK (length(instructions) >= 1 AND length(instructions) <= 16000),
  CONSTRAINT bot_skills_name_check CHECK (length(name) <= 64 AND name REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT bot_skills_revision_check CHECK (revision > 0),
  CONSTRAINT bot_skills_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE,
  CONSTRAINT bot_skills_pkey PRIMARY KEY (bot_id, name)
) STRICT;
