-- An empty author identifies the channel itself, or the peer in a direct conversation.
CREATE TABLE messenger_display_names (
  account_id TEXT COLLATE NOCASE NOT NULL,
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  channel_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 256),
  PRIMARY KEY (account_id,channel_id,author_id),
  FOREIGN KEY (account_id,owner_user_id) REFERENCES messenger_accounts(id,owner_user_id) ON DELETE CASCADE
) STRICT;

CREATE TRIGGER clear_messenger_display_names
AFTER UPDATE OF deleted_at,provider,external_id,owner_user_id ON messenger_accounts
WHEN NEW.deleted_at IS NOT NULL OR NEW.provider<>OLD.provider
  OR NEW.external_id<>OLD.external_id OR NEW.owner_user_id<>OLD.owner_user_id
BEGIN
  DELETE FROM messenger_display_names WHERE account_id=OLD.id;
END;
