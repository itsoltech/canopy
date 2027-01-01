CREATE TABLE discord_account_owners (
  account_id TEXT COLLATE NOCASE PRIMARY KEY,
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  bot_user_id TEXT NOT NULL CHECK (bot_user_id REGEXP '^[0-9]{1,20}$'),
  discord_user_id TEXT NOT NULL CHECK (discord_user_id REGEXP '^[0-9]{1,20}$' AND discord_user_id<>bot_user_id),
  name TEXT NOT NULL,
  FOREIGN KEY (account_id,owner_user_id) REFERENCES messenger_accounts(id,owner_user_id) ON DELETE CASCADE
) STRICT;

-- A soft delete or identity change must revoke verification even if the old identity returns.
CREATE TRIGGER revoke_discord_account_owner
AFTER UPDATE OF deleted_at,provider,external_id,owner_user_id ON messenger_accounts
WHEN NEW.deleted_at IS NOT NULL OR NEW.provider<>OLD.provider
  OR NEW.external_id<>OLD.external_id OR NEW.owner_user_id<>OLD.owner_user_id
BEGIN
  DELETE FROM discord_account_owners WHERE account_id=OLD.id;
END;
