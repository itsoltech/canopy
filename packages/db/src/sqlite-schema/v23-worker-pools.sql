-- Infrastructure belongs to this gateway. No provider secret or bootstrap token is stored here.
CREATE TABLE worker_pool_policies (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id),
  pool_id TEXT NOT NULL,
  template_hash TEXT NOT NULL,
  policy TEXT NOT NULL CHECK (json_valid(policy)),
  PRIMARY KEY (owner_user_id, pool_id)
) STRICT;

CREATE TABLE worker_pool_leases (
  id TEXT COLLATE NOCASE PRIMARY KEY CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id),
  pool_id TEXT NOT NULL,
  template_hash TEXT NOT NULL,
  request_id TEXT COLLATE NOCASE CHECK (request_id IS NULL OR canopy_uuid(request_id)),
  project_id TEXT COLLATE NOCASE,
  source_workspace_id TEXT COLLATE NOCASE,
  revision TEXT NOT NULL DEFAULT '',
  include_changes INTEGER NOT NULL DEFAULT 0 CHECK (include_changes IN (0,1)),
  provider TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  enrollment_id TEXT COLLATE NOCASE UNIQUE REFERENCES worker_enrollments(id),
  worker_id TEXT COLLATE NOCASE UNIQUE REFERENCES workers(id),
  workspace_id TEXT COLLATE NOCASE,
  resource TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK (state IN ('queued','creating','warming','warm','enrolling','copying',
      'ready','stopping','stopped','starting','recovering','deleting','deleted','failed','missing')),
  retire_on_start INTEGER NOT NULL DEFAULT 0 CHECK (retire_on_start IN (0,1)),
  error TEXT NOT NULL DEFAULT '',
  created_ms INTEGER NOT NULL,
  updated_ms INTEGER NOT NULL,
  expires_ms INTEGER NOT NULL DEFAULT 0,
  UNIQUE (owner_user_id,request_id),
  CHECK ((request_id IS NULL) = (project_id IS NULL) AND (project_id IS NULL) = (source_workspace_id IS NULL))
) STRICT;

CREATE INDEX worker_pool_queue ON worker_pool_leases(owner_user_id,pool_id,state,created_ms);

CREATE TRIGGER worker_pool_redemption AFTER UPDATE OF worker_id ON worker_enrollments
WHEN NEW.worker_id IS NOT NULL AND OLD.worker_id IS NULL
BEGIN
  UPDATE worker_pool_leases SET worker_id=NEW.worker_id
    WHERE enrollment_id=NEW.id AND owner_user_id=NEW.owner_user_id AND state='enrolling';
END;

CREATE TABLE worker_pool_intervals (
  lease_id TEXT COLLATE NOCASE NOT NULL REFERENCES worker_pool_leases(id),
  started_ms INTEGER NOT NULL,
  ended_ms INTEGER,
  hourly_usd REAL NOT NULL CHECK (hourly_usd>=0),
  CHECK (ended_ms IS NULL OR ended_ms>=started_ms)
) STRICT;

CREATE UNIQUE INDEX worker_pool_running ON worker_pool_intervals(lease_id) WHERE ended_ms IS NULL;
CREATE INDEX worker_pool_history ON worker_pool_intervals(lease_id,started_ms);
