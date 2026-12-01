CREATE TABLE telegram_channel_history (
  route_id uuid NOT NULL REFERENCES bot_channel_routes(id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  message_id integer NOT NULL CHECK (message_id > 0),
  author_id text NOT NULL,
  author_name varchar(256),
  text varchar(4096) NOT NULL,
  provider_timestamp text NOT NULL,
  edit_date bigint,
  update_id bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (route_id, channel_id, message_id)
);

-- Only the admitted external input is eligible. A processed message marked edited can
-- contain an obsolete version: the old gateway deliberately kept its delivered text.
WITH saved AS (
  SELECT r.id AS route_id, c.channel_id, m.source_message_id::integer AS message_id, m.author_id,
    min(m.provider_timestamp) AS provider_timestamp,
    CASE WHEN count(*)=1 THEN min(m.text)
      ELSE string_agg(regexp_replace(m.text, E'^\\[Message part [0-9]+/[0-9]+\\]\\n', ''), '' ORDER BY m.id)
    END AS text
  FROM messenger_accounts a
  JOIN bot_channel_routes r ON r.account_id=a.id AND r.owner_user_id=a.owner_user_id
  JOIN bots b ON b.id=r.bot_id AND b.owner_user_id=r.owner_user_id
  JOIN bot_channel_conversations c ON c.route_id=r.id AND NOT c.direct
  JOIN bot_channel_messages m ON m.conversation_id=c.id AND m.author_id=ANY(r.user_ids)
  WHERE a.provider='telegram' AND a.deleted_at IS NULL AND r.deleted_at IS NULL AND b.deleted_at IS NULL
    AND c.channel_id=ANY(r.channel_ids) AND c.channel_id ~ '^-[1-9][0-9]*$'
    AND m.source_message_id ~ '^[1-9][0-9]{0,9}$' AND pg_input_is_valid(m.source_message_id,'integer')
  GROUP BY r.id,c.channel_id,m.source_message_id,m.author_id
  HAVING NOT bool_or(m.deleted)
    AND NOT (bool_or(m.source_edited) AND bool_or(m.state<>'buffered' OR m.input_id IS NOT NULL))
)
INSERT INTO telegram_channel_history(route_id,channel_id,message_id,author_id,text,provider_timestamp)
  SELECT route_id,channel_id,message_id,author_id,left(text,4096),provider_timestamp FROM saved;

CREATE FUNCTION revoke_telegram_channel_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM telegram_channel_history WHERE route_id=NEW.id
    AND (NEW.deleted_at IS NOT NULL OR NOT channel_id=ANY(NEW.channel_ids) OR NOT author_id=ANY(NEW.user_ids));
  RETURN NEW;
END;
$$;
CREATE TRIGGER revoke_telegram_channel_history AFTER UPDATE OF channel_ids,user_ids,deleted_at ON bot_channel_routes
  FOR EACH ROW WHEN (NOT OLD.channel_ids <@ NEW.channel_ids OR NOT OLD.user_ids <@ NEW.user_ids
    OR OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION revoke_telegram_channel_history();
