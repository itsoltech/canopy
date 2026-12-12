-- The item owns its turn and text. A new save always gets a new identity.
CREATE TABLE saved_replies (
  id TEXT COLLATE NOCASE NOT NULL UNIQUE DEFAULT (canopy_random_uuid()) CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  thread_id TEXT COLLATE NOCASE NOT NULL,
  item_id TEXT NOT NULL,
  saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')) CHECK (canopy_timestamp(saved_at, 6)),
  PRIMARY KEY (thread_id, item_id),
  FOREIGN KEY (owner_user_id, thread_id) REFERENCES threads(owner_user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (thread_id, item_id) REFERENCES thread_items(thread_id, item_id) ON DELETE CASCADE
) STRICT;

CREATE INDEX saved_replies_owner_time ON saved_replies (owner_user_id, saved_at);

-- A soft delete or rewind keeps the transcript but ends the save, even after undo.
CREATE TRIGGER saved_replies_delete_thread AFTER UPDATE OF deleted_at ON threads
WHEN NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM saved_replies WHERE thread_id=NEW.id;
END;

CREATE TRIGGER saved_replies_hide_turn AFTER UPDATE OF rewind_id, withdrawn ON turns
WHEN NEW.rewind_id IS NOT NULL OR NEW.withdrawn IS NOT NULL
BEGIN
  DELETE FROM saved_replies WHERE thread_id=NEW.thread_id AND item_id IN
    (SELECT item_id FROM thread_items WHERE thread_id=NEW.thread_id AND turn_id=NEW.id);
END;

CREATE TRIGGER saved_replies_change_turn AFTER UPDATE OF turn_id ON thread_items
WHEN NEW.turn_id IS NOT OLD.turn_id
BEGIN
  DELETE FROM saved_replies WHERE thread_id=OLD.thread_id AND item_id=OLD.item_id;
END;
