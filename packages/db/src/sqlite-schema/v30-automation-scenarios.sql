CREATE TABLE automation_scenarios (
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  flow_id TEXT COLLATE NOCASE NOT NULL,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 4294967295),
  data TEXT NOT NULL CHECK (json_type(data)='array'),
  PRIMARY KEY (owner_user_id,flow_id),
  FOREIGN KEY (owner_user_id,flow_id) REFERENCES automation_flows(owner_user_id,id) ON DELETE CASCADE
) STRICT;
