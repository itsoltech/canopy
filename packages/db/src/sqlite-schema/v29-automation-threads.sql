-- Links outlive the bounded run history. The source digest includes its provider and entity type.
CREATE TABLE automation_threads (
  thread_id TEXT COLLATE NOCASE PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT COLLATE NOCASE NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_digest TEXT NOT NULL
) STRICT;

CREATE INDEX automation_thread_source ON automation_threads(owner_user_id,project_id,source_digest);
