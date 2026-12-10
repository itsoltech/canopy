ALTER TABLE bots ADD COLUMN history_generation TEXT NOT NULL DEFAULT ''
  CHECK (history_generation='' OR canopy_uuid(history_generation));

-- Completed request receipts contain no transcript text. A new attempt gets its own
-- lease identity, including when the client retries after a gateway restart.
CREATE TABLE bot_history_resets (
  id TEXT COLLATE NOCASE PRIMARY KEY CHECK (canopy_uuid(id)),
  bot_id TEXT COLLATE NOCASE NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  cutoff_seq INTEGER NOT NULL,
  lease_until TEXT CHECK (lease_until IS NULL OR canopy_timestamp(lease_until,6)),
  UNIQUE(bot_id,request_id)
) STRICT;

CREATE UNIQUE INDEX bot_history_reset_active ON bot_history_resets(bot_id) WHERE lease_until IS NOT NULL;

CREATE TABLE bot_history_reset_turns (
  reset_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_history_resets(id) ON DELETE CASCADE,
  turn_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_turns(id),
  PRIMARY KEY(reset_id,turn_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX bot_history_reset_turn ON bot_history_reset_turns(turn_id);

-- A reaction, retry or late message changing the selected prefix invalidates
-- the snapshot. New queued turns have no membership and retain their place.
CREATE TRIGGER bot_history_reset_message_update AFTER UPDATE ON bot_messages
WHEN EXISTS(SELECT 1 FROM bot_history_reset_turns WHERE turn_id IN (OLD.turn_id,NEW.turn_id))
BEGIN
  DELETE FROM bot_history_resets WHERE lease_until IS NOT NULL AND id IN (
    SELECT reset_id FROM bot_history_reset_turns WHERE turn_id IN (OLD.turn_id,NEW.turn_id));
END;

CREATE TRIGGER bot_history_reset_message_insert AFTER INSERT ON bot_messages
WHEN EXISTS(SELECT 1 FROM bot_history_reset_turns WHERE turn_id=NEW.turn_id)
BEGIN
  DELETE FROM bot_history_resets WHERE lease_until IS NOT NULL AND id IN (
    SELECT reset_id FROM bot_history_reset_turns WHERE turn_id=NEW.turn_id);
END;

CREATE TRIGGER bot_history_reset_message_delete AFTER DELETE ON bot_messages
WHEN EXISTS(SELECT 1 FROM bot_history_reset_turns WHERE turn_id=OLD.turn_id)
BEGIN
  DELETE FROM bot_history_resets WHERE lease_until IS NOT NULL AND id IN (
    SELECT reset_id FROM bot_history_reset_turns WHERE turn_id=OLD.turn_id);
END;

CREATE TRIGGER bot_history_reset_turn_update AFTER UPDATE OF input,status,checkpoint,bot_id,conversation_id ON bot_turns
WHEN EXISTS(SELECT 1 FROM bot_history_reset_turns WHERE turn_id=OLD.id)
BEGIN
  DELETE FROM bot_history_resets WHERE lease_until IS NOT NULL AND id IN (
    SELECT reset_id FROM bot_history_reset_turns WHERE turn_id=OLD.id);
END;
