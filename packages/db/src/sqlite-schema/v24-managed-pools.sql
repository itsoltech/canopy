-- A policy revision can change without altering the immutable template used by a running machine.
CREATE TABLE worker_pool_configurations (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id),
  pool_id TEXT NOT NULL,
  revision TEXT NOT NULL CHECK (canopy_uuid(revision)),
  config TEXT NOT NULL CHECK (json_valid(config) AND json_type(config,'$.credentials') IS NULL),
  credentials BLOB NOT NULL,
  PRIMARY KEY (owner_user_id, pool_id)
) STRICT;

-- Trials have no project or workspace. Their identity survives cleanup for idempotent retries.
ALTER TABLE worker_pool_leases ADD COLUMN trial_request_id TEXT COLLATE NOCASE
  CHECK (trial_request_id IS NULL OR (canopy_uuid(trial_request_id) AND request_id IS NULL AND project_id IS NULL
    AND state NOT IN ('warm','ready','copying','starting','recovering','stopped')));
CREATE UNIQUE INDEX worker_pool_trials ON worker_pool_leases(owner_user_id,trial_request_id)
  WHERE trial_request_id IS NOT NULL;
