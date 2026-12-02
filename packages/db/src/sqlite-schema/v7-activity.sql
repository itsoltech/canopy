CREATE TABLE owner_activity_days (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  threads INTEGER NOT NULL DEFAULT 0,
  subagents INTEGER NOT NULL DEFAULT 0,
  turns INTEGER NOT NULL DEFAULT 0,
  messages INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_user_id, day)
) STRICT, WITHOUT ROWID;

CREATE TABLE owner_activity_agents (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  provider TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, day, provider, profile_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE owner_activity_coverage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  tracking_since TEXT NOT NULL
) STRICT;

INSERT INTO owner_activity_coverage VALUES (1, date('now'));
