-- A NULL wire_size queues an inline command for incremental conversion.
CREATE TABLE bot_command_tool_storage (
  command_id TEXT COLLATE NOCASE PRIMARY KEY REFERENCES worker_commands(id) ON DELETE CASCADE,
  wire_size INTEGER CHECK (wire_size > 0)
) STRICT, WITHOUT ROWID;
CREATE INDEX bot_command_tool_backfill ON bot_command_tool_storage(command_id) WHERE wire_size IS NULL;

CREATE TABLE bot_tool_definitions (
  id INTEGER PRIMARY KEY,
  digest TEXT NOT NULL UNIQUE,
  payload BLOB NOT NULL
) STRICT;

CREATE TABLE bot_command_tools (
  command_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_command_tool_storage(command_id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  definition_id INTEGER NOT NULL REFERENCES bot_tool_definitions(id),
  PRIMARY KEY(command_id, ordinal)
) STRICT, WITHOUT ROWID;
CREATE INDEX bot_command_tools_definition ON bot_command_tools(definition_id);

CREATE TRIGGER bot_tool_definition_unused AFTER DELETE ON bot_command_tools BEGIN
  DELETE FROM bot_tool_definitions WHERE id=OLD.definition_id AND NOT EXISTS (
    SELECT 1 FROM bot_command_tools WHERE definition_id=OLD.definition_id
  );
END;

CREATE TRIGGER bot_command_tools_insert AFTER INSERT ON worker_commands
WHEN NEW.kind='runBotTurn' AND length(NEW.payload)>0 BEGIN
  INSERT INTO bot_command_tool_storage(command_id) VALUES(NEW.id);
END;

CREATE TRIGGER bot_command_tools_replace AFTER UPDATE OF payload ON worker_commands
WHEN NEW.kind='runBotTurn' AND OLD.payload IS NOT NEW.payload BEGIN
  DELETE FROM bot_command_tool_storage WHERE command_id=NEW.id;
  INSERT INTO bot_command_tool_storage(command_id) SELECT NEW.id WHERE length(NEW.payload)>0;
END;

INSERT INTO bot_command_tool_storage(command_id)
SELECT id FROM worker_commands WHERE kind='runBotTurn' AND length(payload)>0;
