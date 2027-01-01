CREATE TABLE autoresearch_plans (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(id)),
  thread_id TEXT COLLATE NOCASE NOT NULL,
  config_json TEXT NOT NULL CHECK (json_valid(config_json) AND json_type(config_json)='object'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  PRIMARY KEY (owner_user_id,id),
  FOREIGN KEY (owner_user_id,thread_id) REFERENCES threads(owner_user_id,id) ON DELETE CASCADE
) STRICT;

CREATE INDEX autoresearch_plans_thread ON autoresearch_plans(owner_user_id,thread_id,created_at,id);

-- Thread deletion retains the thread identity. Discard its drafts and reject late writes.
CREATE TRIGGER thread_delete_autoresearch_plans AFTER UPDATE OF deleted_at ON threads
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM autoresearch_plans WHERE owner_user_id=NEW.owner_user_id AND thread_id=NEW.id;
END;

CREATE TRIGGER autoresearch_plans_insert BEFORE INSERT ON autoresearch_plans
WHEN EXISTS (SELECT 1 FROM threads WHERE owner_user_id=NEW.owner_user_id AND id=NEW.thread_id AND deleted_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'This thread has been permanently deleted.');
END;

CREATE TRIGGER autoresearch_plans_move BEFORE UPDATE OF owner_user_id,thread_id ON autoresearch_plans
WHEN EXISTS (SELECT 1 FROM threads WHERE owner_user_id=NEW.owner_user_id AND id=NEW.thread_id AND deleted_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'This thread has been permanently deleted.');
END;

CREATE TABLE autoresearch_templates (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(id)),
  name TEXT NOT NULL CHECK (length(trim(name))>0),
  config_json TEXT NOT NULL CHECK (json_valid(config_json) AND json_type(config_json)='object'),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(updated_at,6)),
  PRIMARY KEY (owner_user_id,id)
) STRICT;

CREATE INDEX autoresearch_templates_recent ON autoresearch_templates(owner_user_id,updated_at DESC,id DESC);
