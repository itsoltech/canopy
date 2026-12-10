CREATE TRIGGER projects_protect_scratch BEFORE UPDATE ON projects
WHEN NEW.kind IS NOT OLD.kind OR (OLD.kind='scratch' AND
  (NEW.name IS NOT OLD.name OR NEW.owner_user_id IS NOT OLD.owner_user_id OR NEW.archived_at IS NOT NULL))
BEGIN
  SELECT RAISE(ABORT, 'system project identity is immutable');
END;

CREATE TRIGGER immutable_github_connector BEFORE UPDATE OF id, owner_user_id, github_account_id, github_repository_id, connector_type
ON connector_accounts
WHEN (OLD.connector_type='github_repository' OR NEW.connector_type='github_repository') AND
  (OLD.id, OLD.owner_user_id, OLD.github_account_id, OLD.github_repository_id, OLD.connector_type)
  IS DISTINCT FROM (NEW.id, NEW.owner_user_id, NEW.github_account_id, NEW.github_repository_id, NEW.connector_type)
BEGIN
  SELECT RAISE(ABORT, 'GitHub repository binding is immutable');
END;

CREATE TRIGGER turns_import_gate BEFORE INSERT ON turns
WHEN NEW.trigger <> 'import' AND EXISTS (SELECT 1 FROM thread_imports WHERE thread_id=NEW.thread_id)
  AND (EXISTS (SELECT 1 FROM thread_imports WHERE thread_id=NEW.thread_id AND mode='history')
    OR EXISTS (SELECT 1 FROM import_items WHERE thread_id=NEW.thread_id AND status IN ('pending','importing'))
    OR EXISTS (SELECT 1 FROM threads WHERE id=NEW.thread_id AND provider_thread_id IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'this imported thread takes no turns now');
END;

CREATE TRIGGER threads_purge_lifecycle BEFORE UPDATE ON threads
WHEN OLD.purged_at IS NOT NULL AND (NEW.deleted_at IS NULL OR NEW.purged_at IS NOT OLD.purged_at)
BEGIN
  SELECT RAISE(ABORT, 'This thread has been permanently deleted.');
END;

-- SQLite cannot assign to NEW. Keep the retained identity free of content after any late writer.
CREATE TRIGGER threads_purge_redact AFTER UPDATE ON threads
WHEN OLD.purged_at IS NOT NULL AND (NEW.title <> '' OR NEW.title_context <> ''
  OR json(NEW.settings) <> '{}' OR NEW.title_requested OR NEW.status_detail IS NOT NULL
  OR NEW.newest_pull_request IS NOT NULL OR NEW.schedule_name <> '')
BEGIN
  INSERT INTO canopy_replication_adjustments VALUES('threads',NEW.id,'threads_purge_redact');
  UPDATE threads SET title='', title_context='', settings='{}', title_requested=0, status_detail=NULL,
    newest_pull_request=NULL, schedule_name='' WHERE id=NEW.id;
  DELETE FROM canopy_replication_adjustments
    WHERE table_name='threads' AND entity_id=NEW.id AND reason='threads_purge_redact';
END;

CREATE TRIGGER linked_spawn_sandbox_profile BEFORE INSERT ON computer_agent_calls
WHEN NEW.direction='outgoing' AND NEW.actor_kind='thread' AND NEW.operation='spawn'
  AND EXISTS (SELECT 1 FROM threads WHERE id=NEW.actor_id AND owner_user_id=NEW.owner_user_id
    AND json_type(settings,'$.sandboxProfile') <> 'null')
BEGIN
  SELECT RAISE(ABORT, 'This thread cannot spawn across computers while a sandbox profile is selected.');
END;

CREATE TRIGGER schedule_sandbox_profile_update BEFORE UPDATE OF new_thread ON schedules
WHEN json_type(OLD.new_thread,'$.sandboxProfile') <> 'null'
  AND (NEW.new_thread->'sandboxProfile' IS NULL OR NOT canopy_json_equal(
    OLD.new_thread->'sandboxProfile',NEW.new_thread->'sandboxProfile'))
  AND canopy_current_setting('canopy.sandbox_profile_schedule_write') IS NOT '1'
BEGIN
  SELECT RAISE(ABORT, 'Updating the scheduled sandbox profile requires a compatible gateway.');
END;
