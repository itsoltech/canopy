CREATE TABLE personal_vault_entries (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  origin TEXT NOT NULL,
  kind TEXT NOT NULL,
  fields TEXT NOT NULL CHECK (json_valid(fields) AND canopy_string_array(fields)),
  ciphertext BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  UNIQUE (owner_user_id,id)
) STRICT;

-- A grant and its bot and entry must belong to the same owner.
CREATE UNIQUE INDEX bots_owner_id ON bots(owner_user_id,id);

CREATE TABLE personal_vault_grants (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_id TEXT COLLATE NOCASE NOT NULL,
  entry_id TEXT COLLATE NOCASE NOT NULL,
  operation TEXT NOT NULL,
  fields TEXT NOT NULL CHECK (json_valid(fields) AND json_type(fields)='array'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  FOREIGN KEY (owner_user_id,bot_id) REFERENCES bots(owner_user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (owner_user_id,entry_id) REFERENCES personal_vault_entries(owner_user_id,id) ON DELETE CASCADE,
  UNIQUE (bot_id,entry_id,operation,fields)
) STRICT;

CREATE INDEX personal_vault_grants_entry ON personal_vault_grants(owner_user_id,entry_id);

CREATE TABLE personal_vault_requests (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_id TEXT COLLATE NOCASE NOT NULL,
  turn_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(turn_id)),
  origin TEXT NOT NULL,
  operation TEXT NOT NULL,
  fields TEXT NOT NULL CHECK (json_valid(fields) AND json_type(fields)='array'),
  details TEXT NOT NULL CHECK (json_valid(details) AND json_type(details)='object'),
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  FOREIGN KEY (owner_user_id,bot_id) REFERENCES bots(owner_user_id,id) ON DELETE CASCADE
) STRICT;

CREATE INDEX personal_vault_requests_turn ON personal_vault_requests(bot_id,turn_id);
