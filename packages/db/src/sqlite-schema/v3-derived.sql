-- UpdateService owns these two capability keys. Neither the thread header nor the mirrored
-- worker overview projects the update state, command or download percentage.
DROP TRIGGER replication_workers_update;
CREATE TRIGGER replication_workers_update AFTER UPDATE ON workers
WHEN OLD.id IS NOT NEW.id OR OLD.owner_user_id IS NOT NEW.owner_user_id OR OLD.name IS NOT NEW.name
  OR OLD.os IS NOT NEW.os OR OLD.arch IS NOT NEW.arch OR OLD.version IS NOT NEW.version
  OR OLD.credential_hash IS NOT NEW.credential_hash OR OLD.revoked_at IS NOT NEW.revoked_at
  OR OLD.created_at IS NOT NEW.created_at OR OLD.archived_at IS NOT NEW.archived_at
  OR (OLD.capabilities IS NOT NEW.capabilities AND NOT canopy_json_equal(
    json_remove(OLD.capabilities,'$.update','$.updateCommand'),
    json_remove(NEW.capabilities,'$.update','$.updateCommand')))
BEGIN
  INSERT INTO canopy_replication_pending(action,kind,entity_id) VALUES('metadata','workers',NEW.id);
END;

-- Direct journal entries already identify the root. Metadata entries can match several
-- roots, including both ends of a fork. UNION visits each affected thread only once.
DROP TRIGGER thread_replication_change;
CREATE TRIGGER thread_replication_change AFTER INSERT ON computer_thread_changes
WHEN NEW.entity_kind IS NOT 'thread_controls'
BEGIN
  INSERT INTO canopy_replication_change(thread_id,kind,entity_id)
    WITH RECURSIVE affected(id) AS (
      SELECT t.id FROM threads t WHERE t.id=NEW.thread_id AND t.owner_user_id=NEW.owner_user_id
      UNION SELECT t.id FROM threads t WHERE NEW.thread_id IS NULL
        AND NEW.entity_kind IN ('workers','projects','project_workspaces') AND t.owner_user_id=NEW.owner_user_id
        AND ((NEW.entity_kind='workers' AND t.worker_id=NEW.entity_id)
          OR (NEW.entity_kind='projects' AND t.project_id=NEW.entity_id)
          OR (NEW.entity_kind='project_workspaces' AND t.workspace_id=NEW.entity_id))
      UNION SELECT t.id FROM affected a CROSS JOIN threads t INDEXED BY threads_fork_source
        ON t.fork_source_thread_id=a.id WHERE t.owner_user_id=NEW.owner_user_id
    )
    SELECT a.id,CASE NEW.entity_kind WHEN 'thread_items' THEN 'item' WHEN 'turns' THEN 'turn'
      WHEN 'thread_events' THEN 'notice' WHEN 'interaction_requests' THEN 'interaction' WHEN 'goals' THEN 'goal'
      WHEN 'turn_steers' THEN 'steer' WHEN 'agent_bus_calls' THEN 'delivery' WHEN 'history_reset' THEN 'history_reset'
      ELSE 'thread' END,NEW.entity_id
    FROM affected a CROSS JOIN thread_replication_clock c ON c.thread_id=a.id ORDER BY a.id;
END;
