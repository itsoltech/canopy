CREATE TABLE automation_flows (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(id)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 4294967295),
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  graph_json TEXT NOT NULL CHECK (json_valid(graph_json)),
  status TEXT NOT NULL DEFAULT '',
  next_run_at TEXT NOT NULL DEFAULT '' CHECK (next_run_at='' OR canopy_timestamp(next_run_at,6)),
  cursor TEXT NOT NULL DEFAULT '',
  state_version INTEGER NOT NULL DEFAULT 0 CHECK (state_version>=0),
  PRIMARY KEY (owner_user_id,id)
) STRICT;

CREATE INDEX automation_due ON automation_flows(owner_user_id,next_run_at,id)
  WHERE enabled=1 AND next_run_at<>'';

-- A single poll can start multiple runs in the same millisecond.
CREATE TABLE automation_runs (
  sequence INTEGER PRIMARY KEY,
  id TEXT COLLATE NOCASE NOT NULL UNIQUE CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  flow_id TEXT COLLATE NOCASE NOT NULL,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')),
  event TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Running',
  detail TEXT NOT NULL DEFAULT '',
  thread_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_type(thread_ids)='array'),
  FOREIGN KEY (owner_user_id,flow_id) REFERENCES automation_flows(owner_user_id,id) ON DELETE CASCADE
) STRICT;

CREATE INDEX automation_run_history ON automation_runs(owner_user_id,flow_id,sequence DESC);
