CREATE TRIGGER project_logins_name_free_insert BEFORE INSERT ON project_logins
WHEN EXISTS (SELECT 1 FROM project_secrets WHERE project_id=NEW.project_id AND name=NEW.name)
BEGIN
  SELECT RAISE(ABORT, 'a project secret already uses this name');
END;

CREATE TRIGGER project_logins_name_free_update BEFORE UPDATE OF name ON project_logins
WHEN EXISTS (SELECT 1 FROM project_secrets WHERE project_id=NEW.project_id AND name=NEW.name)
BEGIN
  SELECT RAISE(ABORT, 'a project secret already uses this name');
END;

CREATE TRIGGER project_logins_revoke_leases_delete AFTER DELETE ON project_logins
BEGIN
  UPDATE project_secret_leases SET status='revoked', revision=revision+1, file_path=NULL
  WHERE project_id=OLD.project_id AND name=OLD.name AND status='saved' AND login;
  UPDATE project_login_decisions SET status='revoked', revision=revision+1
  WHERE project_id=OLD.project_id AND name=OLD.name AND status IN ('pending','allowed');
END;

CREATE TRIGGER project_logins_revoke_leases_update AFTER UPDATE ON project_logins
BEGIN
  UPDATE project_secret_leases SET status='revoked', revision=revision+1, file_path=NULL
  WHERE project_id=OLD.project_id AND name=OLD.name AND status='saved' AND login;
  UPDATE project_login_decisions SET status='revoked', revision=revision+1
  WHERE project_id=OLD.project_id AND name=OLD.name AND status IN ('pending','allowed');
END;

CREATE TRIGGER project_secrets_name_free_insert BEFORE INSERT ON project_secrets
WHEN EXISTS (SELECT 1 FROM project_logins WHERE project_id=NEW.project_id AND name=NEW.name)
BEGIN
  SELECT RAISE(ABORT, 'a project login already uses this name');
END;

CREATE TRIGGER project_secrets_name_free_update BEFORE UPDATE OF name ON project_secrets
WHEN EXISTS (SELECT 1 FROM project_logins WHERE project_id=NEW.project_id AND name=NEW.name)
BEGIN
  SELECT RAISE(ABORT, 'a project login already uses this name');
END;

CREATE TRIGGER project_secrets_revoke_leases_delete AFTER DELETE ON project_secrets
BEGIN
  UPDATE project_secret_leases SET status='revoked', revision=revision+1, file_path=NULL
  WHERE project_id=OLD.project_id AND name=OLD.name AND status='saved';
END;

CREATE TRIGGER project_secrets_revoke_leases_update AFTER UPDATE ON project_secrets
BEGIN
  UPDATE project_secret_leases SET status='revoked', revision=revision+1, file_path=NULL
  WHERE project_id=OLD.project_id AND name=OLD.name AND status='saved';
END;

CREATE TRIGGER projects_expire_project_login_decisions AFTER UPDATE OF archived_at, owner_user_id ON projects
WHEN (old.archived_at IS NULL AND new.archived_at IS NOT NULL OR old.owner_user_id <> new.owner_user_id)
BEGIN
  UPDATE project_login_decisions SET status='expired',revision=revision+1
  WHERE project_id=NEW.id AND status IN ('pending','allowed');
END;

CREATE TRIGGER projects_expire_project_secret_leases AFTER UPDATE OF archived_at, owner_user_id ON projects
WHEN (old.archived_at IS NULL AND new.archived_at IS NOT NULL OR old.owner_user_id <> new.owner_user_id)
BEGIN
  UPDATE project_secret_leases SET status='expired',revision=revision+1,file_path=NULL
  WHERE project_id=NEW.id AND status='saved';
END;

CREATE TRIGGER threads_expire_project_login_decisions AFTER UPDATE OF archived_at, deleted_at, moved_to, rewind_pending_id, worker_id, project_id, owner_user_id ON threads
WHEN (old.archived_at IS NULL AND new.archived_at IS NOT NULL OR old.deleted_at IS NULL AND new.deleted_at IS NOT NULL OR old.moved_to IS NULL AND new.moved_to IS NOT NULL OR old.rewind_pending_id IS NULL AND new.rewind_pending_id IS NOT NULL OR old.project_id <> new.project_id OR old.owner_user_id <> new.owner_user_id)
BEGIN
  UPDATE project_login_decisions SET status='expired',revision=revision+1
  WHERE thread_id=NEW.id AND status IN ('pending','allowed');
END;

CREATE TRIGGER threads_expire_project_secret_leases AFTER UPDATE OF archived_at, deleted_at, moved_to, rewind_pending_id, worker_id, project_id, owner_user_id ON threads
WHEN (old.archived_at IS NULL AND new.archived_at IS NOT NULL OR old.deleted_at IS NULL AND new.deleted_at IS NOT NULL OR old.moved_to IS NULL AND new.moved_to IS NOT NULL OR old.rewind_pending_id IS NULL AND new.rewind_pending_id IS NOT NULL OR old.worker_id IS DISTINCT FROM new.worker_id OR old.project_id <> new.project_id OR old.owner_user_id <> new.owner_user_id)
BEGIN
  UPDATE project_secret_leases SET status='expired',revision=revision+1,file_path=NULL
  WHERE thread_id=NEW.id AND status='saved';
END;

CREATE TRIGGER turns_expire_project_login_decisions AFTER UPDATE OF status, rewind_id ON turns
WHEN (old.status = 'running' AND (new.status <> 'running' OR new.rewind_id IS NOT NULL))
BEGIN
  UPDATE project_login_decisions SET status='expired',revision=revision+1
  WHERE turn_id=NEW.id AND status IN ('pending','allowed');
END;

CREATE TRIGGER turns_expire_project_secret_leases AFTER UPDATE OF status, rewind_id ON turns
WHEN (old.status = 'running' AND (new.status <> 'running' OR new.rewind_id IS NOT NULL))
BEGIN
  UPDATE project_secret_leases SET status='expired',revision=revision+1,file_path=NULL
  WHERE turn_id=NEW.id AND status='saved';
END;

CREATE TRIGGER project_login_decision_controls_membership_insert AFTER INSERT ON project_login_decisions
BEGIN
  INSERT INTO canopy_replication_pending(action,thread_id,owner_user_id,kind)
  VALUES('controls',NEW.thread_id,NEW.owner_user_id,'thread_controls');
END;

CREATE TRIGGER project_login_decision_controls_membership_delete AFTER DELETE ON project_login_decisions
BEGIN
  INSERT INTO canopy_replication_pending(action,thread_id,owner_user_id,kind)
  VALUES('controls',OLD.thread_id,OLD.owner_user_id,'thread_controls');
END;

CREATE TRIGGER project_login_decision_controls_metadata AFTER UPDATE ON project_login_decisions
WHEN (old.name IS DISTINCT FROM new.name OR old.status IS DISTINCT FROM new.status)
BEGIN
  INSERT INTO canopy_replication_pending(action,thread_id,owner_user_id,kind)
  VALUES('controls',NEW.thread_id,NEW.owner_user_id,'thread_controls');
END;

CREATE TRIGGER project_secret_controls_membership_insert AFTER INSERT ON project_secret_leases
BEGIN
  INSERT INTO canopy_replication_pending(action,thread_id,owner_user_id,kind)
  VALUES('controls',NEW.thread_id,NEW.owner_user_id,'thread_controls');
END;

CREATE TRIGGER project_secret_controls_membership_delete AFTER DELETE ON project_secret_leases
BEGIN
  INSERT INTO canopy_replication_pending(action,thread_id,owner_user_id,kind)
  VALUES('controls',OLD.thread_id,OLD.owner_user_id,'thread_controls');
END;

CREATE TRIGGER project_secret_controls_metadata AFTER UPDATE ON project_secret_leases
WHEN (old.name IS DISTINCT FROM new.name OR old.status IS DISTINCT FROM new.status OR old.expires_at IS DISTINCT FROM new.expires_at)
BEGIN
  INSERT INTO canopy_replication_pending(action,thread_id,owner_user_id,kind)
  VALUES('controls',NEW.thread_id,NEW.owner_user_id,'thread_controls');
END;
