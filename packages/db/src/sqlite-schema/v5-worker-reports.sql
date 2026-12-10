-- The tool report envelopes carry probe times. Worker views expose the tools themselves,
-- including individual release checks and installation times. Persist the full report.
DROP TRIGGER replication_workers_update;
CREATE TRIGGER replication_workers_update AFTER UPDATE ON workers
WHEN OLD.id IS NOT NEW.id OR OLD.owner_user_id IS NOT NEW.owner_user_id OR OLD.name IS NOT NEW.name
  OR OLD.os IS NOT NEW.os OR OLD.arch IS NOT NEW.arch OR OLD.version IS NOT NEW.version
  OR OLD.credential_hash IS NOT NEW.credential_hash OR OLD.revoked_at IS NOT NEW.revoked_at
  OR OLD.created_at IS NOT NEW.created_at OR OLD.archived_at IS NOT NEW.archived_at
  OR (OLD.capabilities IS NOT NEW.capabilities AND NOT canopy_json_equal(
    json_remove(OLD.capabilities,'$.update','$.updateCommand','$.cliTools.checkedAt','$.agentTools.checkedAt'),
    json_remove(NEW.capabilities,'$.update','$.updateCommand','$.cliTools.checkedAt','$.agentTools.checkedAt')))
BEGIN
  INSERT INTO canopy_replication_pending(action,kind,entity_id) VALUES('metadata','workers',NEW.id);
END;
