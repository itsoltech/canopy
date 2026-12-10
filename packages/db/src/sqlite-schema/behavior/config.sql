CREATE TRIGGER agent_skill_versions_hash_insert AFTER INSERT ON agent_skill_versions
WHEN NEW.content_hash IS NOT config_content_hash(NEW.artifact)
BEGIN
  UPDATE agent_skill_versions SET content_hash=config_content_hash(NEW.artifact) WHERE rowid=NEW.rowid;
END;

CREATE TRIGGER agent_plugin_versions_hash_insert AFTER INSERT ON agent_plugin_versions
WHEN NEW.content_hash IS NOT config_content_hash(NEW.plugin->'$.assignment.artifact')
BEGIN
  UPDATE agent_plugin_versions SET content_hash=config_content_hash(NEW.plugin->'$.assignment.artifact') WHERE rowid=NEW.rowid;
END;

CREATE TRIGGER agent_marketplaces_catalog_insert AFTER INSERT ON agent_marketplaces
BEGIN
  INSERT INTO agent_marketplace_catalogs(owner_user_id,content_hash,plugins)
  VALUES(NEW.owner_user_id,config_content_hash(coalesce(NEW.marketplace->'plugins','[]')),coalesce(NEW.marketplace->'plugins','[]'))
  ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER worker_configs_history_insert AFTER INSERT ON worker_configs
BEGIN
  INSERT INTO worker_config_history (worker_id, version, config, updated_by, updated_at)
  VALUES(NEW.worker_id,NEW.version,NEW.config,NEW.updated_by,NEW.updated_at);
END;

CREATE TRIGGER agent_skill_versions_hash_update AFTER UPDATE ON agent_skill_versions
WHEN NEW.content_hash IS NOT config_content_hash(NEW.artifact)
BEGIN
  UPDATE agent_skill_versions SET content_hash=config_content_hash(NEW.artifact) WHERE rowid=NEW.rowid;
END;

CREATE TRIGGER agent_plugin_versions_hash_update AFTER UPDATE ON agent_plugin_versions
WHEN NEW.content_hash IS NOT config_content_hash(NEW.plugin->'$.assignment.artifact')
BEGIN
  UPDATE agent_plugin_versions SET content_hash=config_content_hash(NEW.plugin->'$.assignment.artifact') WHERE rowid=NEW.rowid;
END;

CREATE TRIGGER agent_marketplaces_catalog_update AFTER UPDATE ON agent_marketplaces
BEGIN
  INSERT INTO agent_marketplace_catalogs(owner_user_id,content_hash,plugins)
  VALUES(NEW.owner_user_id,config_content_hash(coalesce(NEW.marketplace->'plugins','[]')),coalesce(NEW.marketplace->'plugins','[]'))
  ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER worker_configs_history_update AFTER UPDATE ON worker_configs
WHEN NEW.version <> OLD.version
BEGIN
  INSERT INTO worker_config_history (worker_id, version, config, updated_by, updated_at)
  VALUES(NEW.worker_id,NEW.version,NEW.config,NEW.updated_by,NEW.updated_at);
END;

CREATE TRIGGER worker_configs_before_update BEFORE UPDATE ON worker_configs
WHEN NEW.version < OLD.version OR (NEW.version = OLD.version AND NOT canopy_json_equal(NEW.config,OLD.config))
BEGIN
  SELECT RAISE(ABORT, 'changed worker config must have a higher version');
END;

CREATE TRIGGER computer_agents_unlink BEFORE DELETE ON computer_peers
BEGIN
  UPDATE threads SET remote_parent_detached=true
  WHERE owner_user_id=OLD.owner_user_id AND substr(remote_parent_ref, -length('~' || substr(OLD.node_id,1,16))) = '~' || substr(OLD.node_id,1,16);
  UPDATE computer_agent_calls SET detached=true,report_status='dropped'
  WHERE owner_user_id=OLD.owner_user_id AND peer_node_id=OLD.node_id;
END;

CREATE TRIGGER schedules_revision AFTER UPDATE ON schedules
WHEN NEW.version <> OLD.version + 1 AND (
  NEW.id IS NOT OLD.id OR
  NEW.thread_id IS NOT OLD.thread_id OR
  NEW.kind IS NOT OLD.kind OR
  NEW.prompt IS NOT OLD.prompt OR
  NEW.run_at IS NOT OLD.run_at OR
  NEW.cron IS NOT OLD.cron OR
  NEW.timezone IS NOT OLD.timezone OR
  NEW.until IS NOT OLD.until OR
  NEW.max_runs IS NOT OLD.max_runs OR
  NEW.runs IS NOT OLD.runs OR
  NEW.next_run_at IS NOT OLD.next_run_at OR
  NEW.missed_policy IS NOT OLD.missed_policy OR
  NEW.status IS NOT OLD.status OR
  NEW.created_by_user_id IS NOT OLD.created_by_user_id OR
  NEW.created_by_call_id IS NOT OLD.created_by_call_id OR
  NEW.hops IS NOT OLD.hops OR
  NEW.last_turn_id IS NOT OLD.last_turn_id OR
  NEW.created_at IS NOT OLD.created_at OR
  NEW.project_id IS NOT OLD.project_id OR
  NEW.target IS NOT OLD.target OR
  (NEW.new_thread IS NOT OLD.new_thread AND (NEW.new_thread IS NULL OR OLD.new_thread IS NULL OR NOT canopy_json_equal(NEW.new_thread, OLD.new_thread))) OR
  NEW.concurrency IS NOT OLD.concurrency OR
  NEW.name IS NOT OLD.name OR
  NEW.placement_cursor IS NOT OLD.placement_cursor OR
  NEW.last_edited_by_user_id IS NOT OLD.last_edited_by_user_id OR
  NEW.last_edited_at IS NOT OLD.last_edited_at OR
  NEW.memory_audience IS NOT OLD.memory_audience)
BEGIN
  INSERT INTO canopy_replication_adjustments VALUES('schedules',NEW.id,'schedules_revision');
  UPDATE schedules SET version=OLD.version+1 WHERE id=NEW.id;
  DELETE FROM canopy_replication_adjustments
  WHERE table_name='schedules' AND entity_id=NEW.id AND reason='schedules_revision';
END;

CREATE TRIGGER invalidate_slack_app_delete AFTER DELETE ON connector_oauth_apps
WHEN OLD.connector_type='slack'
BEGIN
  UPDATE connector_accounts SET status='needs_reconnect',revision=revision+1,tools='[]'
  WHERE owner_user_id=OLD.owner_user_id AND connector_type='slack';
  UPDATE messenger_accounts SET status='needs_authorization',lease_token=NULL,lease_until=NULL,revision=revision+1
  WHERE owner_user_id=OLD.owner_user_id AND connector_client_id IS NOT NULL;
END;

CREATE TRIGGER invalidate_slack_app_update AFTER UPDATE OF client_id ON connector_oauth_apps
WHEN OLD.connector_type='slack' AND OLD.client_id IS NOT NULL AND NEW.client_id IS NOT OLD.client_id
BEGIN
  UPDATE connector_accounts SET status='needs_reconnect',revision=revision+1,tools='[]'
  WHERE owner_user_id=OLD.owner_user_id AND connector_type='slack';
  UPDATE messenger_accounts SET status='needs_authorization',lease_token=NULL,lease_until=NULL,revision=revision+1
  WHERE owner_user_id=OLD.owner_user_id AND connector_client_id IS NOT NULL;
END;
