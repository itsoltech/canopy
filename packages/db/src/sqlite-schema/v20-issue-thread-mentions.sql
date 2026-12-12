-- Each message contributes independently. A steer belongs to its receiving turn
-- until it falls back to a queued turn, which then owns the editable input.
CREATE TABLE issue_thread_mentions (
  thread_id TEXT COLLATE NOCASE NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  turn_id TEXT COLLATE NOCASE NOT NULL,
  steer_id TEXT COLLATE NOCASE REFERENCES turn_steers(id) ON DELETE CASCADE,
  account_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(account_id)),
  provider TEXT NOT NULL CHECK (provider IN ('github','linear','atlassian')),
  issue_key TEXT COLLATE NOCASE NOT NULL,
  issue_url TEXT NOT NULL,
  FOREIGN KEY (turn_id,thread_id) REFERENCES turns(id,thread_id) ON DELETE CASCADE
) STRICT;

CREATE UNIQUE INDEX issue_thread_mentions_message ON issue_thread_mentions
  (turn_id,coalesce(steer_id,''),account_id,provider,issue_key,issue_url);
CREATE INDEX issue_thread_mentions_steer ON issue_thread_mentions (steer_id) WHERE steer_id IS NOT NULL;
CREATE INDEX issue_thread_mentions_thread ON issue_thread_mentions (thread_id);
CREATE INDEX issue_thread_mentions_lookup ON issue_thread_mentions (account_id,provider,issue_key,thread_id);

-- Use the same projection for live writes, restoring hidden messages and upgrading
-- an existing installation. Linked and older user messages can omit humanAuthored.
CREATE VIEW issue_thread_mention_sources AS
SELECT msg.thread_id, msg.turn_id, msg.steer_id, m.value->>'source' AS account_id,
  m.value->>'$.issue.provider' AS provider, m.value->>'name' AS issue_key, m.value->>'path' AS issue_url
FROM (
  SELECT thread_id, id AS turn_id, CAST(NULL AS TEXT) COLLATE NOCASE AS steer_id, author_user_id, input
  FROM turns
  WHERE trigger='user' AND status<>'cancelled' AND withdrawn IS NULL AND rewind_id IS NULL
  UNION ALL
  SELECT s.thread_id, s.turn_id, s.id, s.author_user_id, s.input
  FROM turn_steers s JOIN turns u ON u.id=s.turn_id AND u.thread_id=s.thread_id
  WHERE s.status IN ('pending','accepted','delivered') AND s.author_user_id IS NOT NULL
    AND u.status<>'cancelled' AND u.withdrawn IS NULL AND u.rewind_id IS NULL
) msg
JOIN threads t ON t.id=msg.thread_id AND t.owner_user_id=msg.author_user_id
CROSS JOIN json_each(msg.input,'$.mentions') m
WHERE t.deleted_at IS NULL AND t.purged_at IS NULL
  AND json_type(msg.input,'$.mentions')='array'
  AND coalesce(json_type(msg.input,'$.humanAuthored'),'true')='true'
  AND CASE WHEN m.type='object' THEN
    m.value->>'kind'='MENTION_KIND_ISSUE'
    AND coalesce(json_type(m.value,'$.issue.pullRequest'),'false')='false'
    AND m.value->>'$.issue.provider' IN ('github','linear','atlassian')
    AND json_type(m.value,'$.issue.title')='text' AND length(trim(m.value->>'$.issue.title')) BETWEEN 1 AND 512
    AND canopy_uuid(account_id)
    AND json_type(m.value,'$.name')='text' AND length(issue_key) BETWEEN 1 AND 256
    AND issue_key NOT REGEXP '[\s\x00-\x1f]'
    AND json_type(m.value,'$.path')='text' AND length(issue_url)<=2048
    AND lower(issue_url) REGEXP '^https://[^/@\s?#\\]+/[^\s?#\\]+$'
    AND (m.value->>'$.issue.provider'<>'github'
      OR lower(issue_url) REGEXP '^https://[^/]+/[^/]+/[^/]+/issues/[1-9][0-9]*/?$')
  END;

INSERT INTO issue_thread_mentions SELECT * FROM issue_thread_mention_sources WHERE true ON CONFLICT DO NOTHING;

CREATE TRIGGER turns_issue_mentions_insert AFTER INSERT ON turns
WHEN NEW.author_user_id IS NOT NULL AND json_type(NEW.input,'$.mentions')='array'
BEGIN
  INSERT INTO issue_thread_mentions SELECT * FROM issue_thread_mention_sources
    WHERE turn_id=NEW.id AND steer_id IS NULL ON CONFLICT DO NOTHING;
END;

-- Rewinding and restoring a turn also changes visibility of the steers it received.
CREATE TRIGGER turns_issue_mentions_update
AFTER UPDATE OF input,author_user_id,status,withdrawn,rewind_id,thread_id,id ON turns
WHEN (OLD.status='cancelled',OLD.withdrawn,OLD.rewind_id,OLD.author_user_id,OLD.thread_id,OLD.id,OLD.input)
  IS NOT (NEW.status='cancelled',NEW.withdrawn,NEW.rewind_id,NEW.author_user_id,NEW.thread_id,NEW.id,NEW.input)
BEGIN
  DELETE FROM issue_thread_mentions WHERE turn_id=OLD.id;
  INSERT INTO issue_thread_mentions SELECT * FROM issue_thread_mention_sources
    WHERE turn_id=NEW.id AND thread_id=NEW.thread_id ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER steers_issue_mentions_insert AFTER INSERT ON turn_steers
WHEN NEW.author_user_id IS NOT NULL AND json_type(NEW.input,'$.mentions')='array'
BEGIN
  INSERT INTO issue_thread_mentions SELECT * FROM issue_thread_mention_sources
    WHERE turn_id=NEW.turn_id AND steer_id=NEW.id ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER steers_issue_mentions_update
AFTER UPDATE OF input,author_user_id,status,thread_id,turn_id,id ON turn_steers
WHEN (OLD.status,OLD.author_user_id,OLD.thread_id,OLD.turn_id,OLD.id,OLD.input)
  IS NOT (NEW.status,NEW.author_user_id,NEW.thread_id,NEW.turn_id,NEW.id,NEW.input)
BEGIN
  DELETE FROM issue_thread_mentions WHERE steer_id=OLD.id;
  INSERT INTO issue_thread_mentions SELECT * FROM issue_thread_mention_sources
    WHERE turn_id=NEW.turn_id AND steer_id=NEW.id ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER threads_issue_mentions_delete AFTER UPDATE OF deleted_at ON threads
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM issue_thread_mentions WHERE thread_id=NEW.id;
END;

CREATE TRIGGER threads_issue_mentions_restore AFTER UPDATE OF deleted_at ON threads
WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL
BEGIN
  INSERT INTO issue_thread_mentions SELECT * FROM issue_thread_mention_sources
    WHERE thread_id=NEW.id ON CONFLICT DO NOTHING;
END;
