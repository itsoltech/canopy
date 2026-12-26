CREATE UNIQUE INDEX projects_owner_id ON projects(owner_user_id,id);

-- A project's results outlive the workers, workspaces and threads used for each trial.
CREATE TABLE autoresearch_runs (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(id)),
  project_id TEXT COLLATE NOCASE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','paused','completed','stopped','failed')),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991),
  state_json TEXT NOT NULL CHECK (json_valid(state_json)),
  cache BLOB NOT NULL DEFAULT X'' CHECK (length(cache)<=262144),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(updated_at,6)),
  PRIMARY KEY (owner_user_id,id),
  FOREIGN KEY (owner_user_id,project_id) REFERENCES projects(owner_user_id,id) ON DELETE CASCADE
) STRICT;

CREATE INDEX autoresearch_recent ON autoresearch_runs(owner_user_id,updated_at DESC,id DESC);
CREATE INDEX autoresearch_active ON autoresearch_runs(owner_user_id,updated_at DESC,id DESC)
  WHERE status='running';
