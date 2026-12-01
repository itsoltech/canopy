-- PG 0245 and 0246. Fresh installations and v1 upgrades execute this same DDL.
CREATE TABLE telegram_channel_history (
  "route_id" TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid("route_id")),
  "channel_id" TEXT NOT NULL,
  "message_id" INTEGER NOT NULL CHECK ("message_id" <= 2147483647),
  "author_id" TEXT NOT NULL,
  "author_name" TEXT CHECK (length("author_name") <= 256 AND instr("author_name", char(0)) = 0),
  "text" TEXT NOT NULL CHECK (length("text") <= 4096 AND instr("text", char(0)) = 0),
  "provider_timestamp" TEXT NOT NULL,
  "edit_date" INTEGER,
  "update_id" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT telegram_channel_history_message_id_check CHECK (message_id > 0),
  CONSTRAINT telegram_channel_history_route_id_fkey FOREIGN KEY (route_id) REFERENCES bot_channel_routes(id) ON DELETE CASCADE,
  CONSTRAINT telegram_channel_history_pkey PRIMARY KEY (route_id, channel_id, message_id)
) STRICT;

ALTER TABLE bot_messages ADD COLUMN messenger_label TEXT;
ALTER TABLE bot_messages ADD COLUMN messenger_body TEXT;
ALTER TABLE bot_channel_messages ADD COLUMN author_name TEXT;

CREATE INDEX bot_channel_inputs_applied_turn ON bot_channel_inputs(turn_id) WHERE status = 'applied';
CREATE INDEX bot_channel_messages_source ON bot_channel_messages(conversation_id, source_message_id);
