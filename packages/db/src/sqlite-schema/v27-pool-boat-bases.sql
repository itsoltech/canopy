CREATE TABLE worker_pool_boat_bases (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  pool_id TEXT NOT NULL,
  generation TEXT NOT NULL CHECK (canopy_uuid(generation)),
  job_id TEXT NOT NULL UNIQUE CHECK (canopy_uuid(job_id)),
  lease_id TEXT NOT NULL REFERENCES worker_pool_leases(id),
  build TEXT NOT NULL,
  sandbox_id TEXT NOT NULL DEFAULT '',
  stop_id TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK (state IN ('creating','ready','deleting')),
  updated_ms INTEGER NOT NULL,
  CHECK (state <> 'ready' OR (sandbox_id <> '' AND stop_id <> '')),
  PRIMARY KEY(owner_user_id,pool_id),
  FOREIGN KEY(owner_user_id,pool_id) REFERENCES worker_pool_configurations(owner_user_id,pool_id) ON DELETE RESTRICT
) STRICT;
