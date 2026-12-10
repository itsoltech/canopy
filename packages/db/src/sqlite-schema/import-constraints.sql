-- PostgreSQL NOT VALID checks accept preexisting rows. Enforce them only on subsequent writes.
CREATE TRIGGER agent_bus_calls_notify_insert
BEFORE INSERT ON agent_bus_calls WHEN NOT (NEW.notify = (NEW.notify_status IS NOT NULL) AND (NOT NEW.notify OR (NEW.tool IN ('spawn_thread', 'start_thread', 'send_message'))) AND (NEW.notify OR NEW.notified_turn_id IS NULL AND NEW.notified_steer_id IS NULL) AND (NEW.notify_status <> 'delivered' OR NEW.notified_turn_id IS NOT NULL OR NEW.notified_steer_id IS NOT NULL) AND (NEW.notify_status <> 'steering' OR NEW.notified_steer_id IS NOT NULL) AND (NEW.notified_turn_id IS NULL OR (NEW.notify_status IN ('delivered', 'consumed_by_wait', 'consumed_by_read', 'superseded'))))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_notify');
END;

CREATE TRIGGER agent_bus_calls_notify_update
BEFORE UPDATE ON agent_bus_calls WHEN NOT (NEW.notify = (NEW.notify_status IS NOT NULL) AND (NOT NEW.notify OR (NEW.tool IN ('spawn_thread', 'start_thread', 'send_message'))) AND (NEW.notify OR NEW.notified_turn_id IS NULL AND NEW.notified_steer_id IS NULL) AND (NEW.notify_status <> 'delivered' OR NEW.notified_turn_id IS NOT NULL OR NEW.notified_steer_id IS NOT NULL) AND (NEW.notify_status <> 'steering' OR NEW.notified_steer_id IS NOT NULL) AND (NEW.notified_turn_id IS NULL OR (NEW.notify_status IN ('delivered', 'consumed_by_wait', 'consumed_by_read', 'superseded'))))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_notify');
END;

CREATE TRIGGER agent_bus_calls_starts_turn_insert
BEFORE INSERT ON agent_bus_calls WHEN NOT (
CASE
    WHEN NEW.tool = 'switch_worktree' AND NEW.status = 'completed' AND json(NEW.arguments) = '{}' AND NEW.result IS NULL THEN true
    ELSE (((NEW.tool IN ('spawn_thread', 'start_thread', 'send_message', 'ask_user')) OR NEW.tool = 'switch_worktree' AND canopy_json_has(NEW.arguments,'continuation')) AND NEW.status <> 'failed') = (NEW.hops IS NOT NULL)
END AND ((NEW.tool IN ('spawn_thread', 'start_thread', 'send_message', 'ask_user')) OR NEW.target_turn_id IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_starts_turn');
END;

CREATE TRIGGER agent_bus_calls_starts_turn_update
BEFORE UPDATE ON agent_bus_calls WHEN NOT (
CASE
    WHEN NEW.tool = 'switch_worktree' AND NEW.status = 'completed' AND json(NEW.arguments) = '{}' AND NEW.result IS NULL THEN true
    ELSE (((NEW.tool IN ('spawn_thread', 'start_thread', 'send_message', 'ask_user')) OR NEW.tool = 'switch_worktree' AND canopy_json_has(NEW.arguments,'continuation')) AND NEW.status <> 'failed') = (NEW.hops IS NOT NULL)
END AND ((NEW.tool IN ('spawn_thread', 'start_thread', 'send_message', 'ask_user')) OR NEW.target_turn_id IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_starts_turn');
END;

CREATE TRIGGER agent_bus_calls_tool_check_insert
BEFORE INSERT ON agent_bus_calls WHEN NOT (NEW.tool IN ('list_agents', 'spawn_thread', 'start_thread', 'send_message', 'wait_threads', 'get_thread', 'read_thread', 'read_provider_history', 'list_threads', 'interrupt_thread', 'close_thread', 'list_interactions', 'answer_interaction', 'schedule_wakeup', 'schedule_recurring', 'list_schedules', 'cancel_schedule', 'list_background_tasks', 'get_background_task', 'stop_background_task', 'ask_user', 'get_answers', 'request_secret', 'show_images', 'show_video', 'import_image_reply', 'render_visual', 'render_html', 'watch_pr_checks', 'list_pr_watches', 'cancel_pr_watch', 'link_pull_request', 'message_delegating_bot', 'find_canopy_settings', 'list_project_secrets', 'switch_worktree', 'update_tasks'))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_tool_check');
END;

CREATE TRIGGER agent_bus_calls_tool_check_update
BEFORE UPDATE ON agent_bus_calls WHEN NOT (NEW.tool IN ('list_agents', 'spawn_thread', 'start_thread', 'send_message', 'wait_threads', 'get_thread', 'read_thread', 'read_provider_history', 'list_threads', 'interrupt_thread', 'close_thread', 'list_interactions', 'answer_interaction', 'schedule_wakeup', 'schedule_recurring', 'list_schedules', 'cancel_schedule', 'list_background_tasks', 'get_background_task', 'stop_background_task', 'ask_user', 'get_answers', 'request_secret', 'show_images', 'show_video', 'import_image_reply', 'render_visual', 'render_html', 'watch_pr_checks', 'list_pr_watches', 'cancel_pr_watch', 'link_pull_request', 'message_delegating_bot', 'find_canopy_settings', 'list_project_secrets', 'switch_worktree', 'update_tasks'))
BEGIN
  SELECT RAISE(ABORT, 'agent_bus_calls_tool_check');
END;

CREATE TRIGGER thread_events_raw_payload_refs_array_insert
BEFORE INSERT ON thread_events WHEN NOT (NEW.raw_payload_refs IS NULL OR json_type(NEW.raw_payload_refs) = 'array')
BEGIN
  SELECT RAISE(ABORT, 'thread_events_raw_payload_refs_array');
END;

CREATE TRIGGER thread_events_raw_payload_refs_array_update
BEFORE UPDATE ON thread_events WHEN NOT (NEW.raw_payload_refs IS NULL OR json_type(NEW.raw_payload_refs) = 'array')
BEGIN
  SELECT RAISE(ABORT, 'thread_events_raw_payload_refs_array');
END;

CREATE TRIGGER threads_archived_by_check_insert
BEFORE INSERT ON threads WHEN NOT (NEW.archived_by IN ('user', 'agent', 'cascade', 'merge', 'inactivity'))
BEGIN
  SELECT RAISE(ABORT, 'threads_archived_by_check');
END;

CREATE TRIGGER threads_archived_by_check_update
BEFORE UPDATE ON threads WHEN NOT (NEW.archived_by IN ('user', 'agent', 'cascade', 'merge', 'inactivity'))
BEGIN
  SELECT RAISE(ABORT, 'threads_archived_by_check');
END;

CREATE TRIGGER github_update_accounts_owner_user_id_account_id_fkey_clear
BEFORE DELETE ON github_accounts
BEGIN
  UPDATE github_update_accounts SET account_id = NULL
  WHERE owner_user_id = OLD.owner_user_id AND account_id = OLD.id;
END;

CREATE TRIGGER messenger_connector_owner_clear
BEFORE DELETE ON connector_accounts
BEGIN
  -- The PG BEFORE DELETE disconnect_messenger_connector runs before the FK's SET NULL.
  UPDATE messenger_accounts SET enabled=false,status='disconnected',lease_until=NULL,lease_token=NULL,
    connector_account_id=NULL
  WHERE connector_account_id = OLD.id AND owner_user_id = OLD.owner_user_id;
END;
