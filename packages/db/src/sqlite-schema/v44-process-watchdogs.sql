DROP TRIGGER agent_bus_calls_tool_check_insert;
DROP TRIGGER agent_bus_calls_tool_check_update;

CREATE TRIGGER agent_bus_calls_tool_check_insert
BEFORE INSERT ON agent_bus_calls WHEN NOT (NEW.tool IN ('list_agents', 'spawn_thread', 'start_thread', 'send_message', 'wait_threads', 'get_thread', 'read_thread', 'read_provider_history', 'list_threads', 'interrupt_thread', 'close_thread', 'list_interactions', 'answer_interaction', 'schedule_wakeup', 'schedule_recurring', 'list_schedules', 'cancel_schedule', 'list_background_tasks', 'get_background_task', 'stop_background_task', 'ask_user', 'get_answers', 'request_secret', 'show_images', 'show_video', 'import_image_reply', 'render_visual', 'render_html', 'watch_pr_checks', 'list_pr_watches', 'cancel_pr_watch', 'link_pull_request', 'message_delegating_bot', 'find_canopy_settings', 'list_project_secrets', 'switch_worktree', 'update_tasks', 'propose_plugin', 'show_model', 'show_timeline', 'create_watchdog', 'list_watchdogs', 'cancel_watchdog'))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_tool_check');
END;

CREATE TRIGGER agent_bus_calls_tool_check_update
BEFORE UPDATE ON agent_bus_calls WHEN NOT (NEW.tool IN ('list_agents', 'spawn_thread', 'start_thread', 'send_message', 'wait_threads', 'get_thread', 'read_thread', 'read_provider_history', 'list_threads', 'interrupt_thread', 'close_thread', 'list_interactions', 'answer_interaction', 'schedule_wakeup', 'schedule_recurring', 'list_schedules', 'cancel_schedule', 'list_background_tasks', 'get_background_task', 'stop_background_task', 'ask_user', 'get_answers', 'request_secret', 'show_images', 'show_video', 'import_image_reply', 'render_visual', 'render_html', 'watch_pr_checks', 'list_pr_watches', 'cancel_pr_watch', 'link_pull_request', 'message_delegating_bot', 'find_canopy_settings', 'list_project_secrets', 'switch_worktree', 'update_tasks', 'propose_plugin', 'show_model', 'show_timeline', 'create_watchdog', 'list_watchdogs', 'cancel_watchdog'))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_tool_check');
END;

CREATE TABLE process_watchdogs (
  id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(owner_user_id)),
  thread_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(thread_id)),
  call_id TEXT COLLATE NOCASE CHECK (call_id IS NULL OR canopy_uuid(call_id)),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('task', 'command', 'pid')),
  target_task_id TEXT,
  command TEXT NOT NULL DEFAULT '',
  pid INTEGER CHECK (pid IS NULL OR pid > 0),
  process_identity TEXT,
  label TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  trigger_on TEXT NOT NULL CHECK (json_valid(trigger_on) AND canopy_array_cardinality(trigger_on) >= 1 AND canopy_array_cardinality(trigger_on) <= 3 AND canopy_array_subset(trigger_on, '["exit", "stdout_match", "stdout_change"]')),
  pattern TEXT,
  match_mode TEXT NOT NULL DEFAULT 'substring' CHECK (match_mode IN ('substring', 'regex')),
  debounce_ms INTEGER NOT NULL DEFAULT 2000 CHECK (debounce_ms BETWEEN 200 AND 60000),
  max_triggers INTEGER NOT NULL DEFAULT 1 CHECK (max_triggers BETWEEN 1 AND 50),
  cooldown_seconds INTEGER NOT NULL DEFAULT 10 CHECK (cooldown_seconds BETWEEN 1 AND 3600),
  include_stderr INTEGER NOT NULL DEFAULT 0 CHECK (include_stderr IN (0, 1)),
  trigger_count INTEGER NOT NULL DEFAULT 0 CHECK (trigger_count >= 0),
  hops INTEGER NOT NULL CHECK (hops >= 1),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended', 'cancelled', 'failed')),
  end_reason TEXT,
  exit_code INTEGER,
  last_matched_line TEXT NOT NULL DEFAULT '',
  output_tail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(updated_at,6)),
  expires_at TEXT NOT NULL CHECK (canopy_timestamp(expires_at,6)),
  last_triggered_at TEXT CHECK (last_triggered_at IS NULL OR canopy_timestamp(last_triggered_at,6)),
  ended_at TEXT CHECK (ended_at IS NULL OR canopy_timestamp(ended_at,6)),
  CONSTRAINT process_watchdogs_ended CHECK ((status = 'active') = (ended_at IS NULL AND end_reason IS NULL)),
  CONSTRAINT process_watchdogs_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT process_watchdogs_owner_user_id_thread_id_fkey FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT process_watchdogs_pkey PRIMARY KEY (id),
  CONSTRAINT process_watchdogs_call_id_key UNIQUE (call_id)
) STRICT;

CREATE INDEX process_watchdogs_active ON process_watchdogs (owner_user_id) WHERE status = 'active';
CREATE INDEX process_watchdogs_thread ON process_watchdogs (thread_id, created_at DESC);
CREATE INDEX process_watchdogs_task ON process_watchdogs (thread_id, target_task_id) WHERE target_kind = 'task' AND status = 'active';

CREATE TABLE process_watchdog_notes (
  id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(id)),
  watchdog_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(watchdog_id)),
  thread_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(thread_id)),
  event_id TEXT,
  body TEXT NOT NULL CHECK (json_valid(body)),
  wake INTEGER NOT NULL DEFAULT 1 CHECK (wake IN (0, 1)),
  hops INTEGER NOT NULL CHECK (hops >= 1),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'steering', 'delivered', 'cancelled')),
  turn_id TEXT COLLATE NOCASE CHECK (turn_id IS NULL OR canopy_uuid(turn_id)),
  steer_id TEXT COLLATE NOCASE CHECK (steer_id IS NULL OR canopy_uuid(steer_id)),
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(updated_at,6)),
  CONSTRAINT process_watchdog_notes_steering CHECK ((status = 'steering') = (steer_id IS NOT NULL) OR status = 'delivered'),
  CONSTRAINT process_watchdog_notes_steer_id_fkey FOREIGN KEY (steer_id) REFERENCES turn_steers(id),
  CONSTRAINT process_watchdog_notes_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
  CONSTRAINT process_watchdog_notes_turn_id_thread_id_fkey FOREIGN KEY (turn_id, thread_id) REFERENCES turns(id, thread_id),
  CONSTRAINT process_watchdog_notes_watchdog_id_fkey FOREIGN KEY (watchdog_id) REFERENCES process_watchdogs(id) ON DELETE CASCADE,
  CONSTRAINT process_watchdog_notes_pkey PRIMARY KEY (id),
  CONSTRAINT process_watchdog_notes_event_id_key UNIQUE (event_id)
) STRICT;

CREATE INDEX process_watchdog_notes_waiting ON process_watchdog_notes (thread_id, created_at) WHERE status = 'waiting';
CREATE INDEX process_watchdog_notes_steer ON process_watchdog_notes (steer_id) WHERE steer_id IS NOT NULL;

CREATE TRIGGER process_watchdogs_purge_content_insert
  BEFORE INSERT ON process_watchdogs
  WHEN EXISTS (SELECT 1 FROM threads t WHERE t.id = NEW.thread_id AND t.purged_at IS NOT NULL
    AND t.id IS NOT canopy_current_setting('canopy.thread_purge'))
  BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER process_watchdogs_purge_content_update
  BEFORE UPDATE ON process_watchdogs
  WHEN EXISTS (SELECT 1 FROM threads t WHERE t.id = NEW.thread_id AND t.purged_at IS NOT NULL
    AND t.id IS NOT canopy_current_setting('canopy.thread_purge'))
  BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER process_watchdog_notes_purge_content_insert
  BEFORE INSERT ON process_watchdog_notes
  WHEN EXISTS (SELECT 1 FROM threads t WHERE t.id = NEW.thread_id AND t.purged_at IS NOT NULL
    AND t.id IS NOT canopy_current_setting('canopy.thread_purge'))
  BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER process_watchdog_notes_purge_content_update
  BEFORE UPDATE ON process_watchdog_notes
  WHEN EXISTS (SELECT 1 FROM threads t WHERE t.id = NEW.thread_id AND t.purged_at IS NOT NULL
    AND t.id IS NOT canopy_current_setting('canopy.thread_purge'))
  BEGIN SELECT RAISE(IGNORE); END;
