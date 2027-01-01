CREATE TABLE worker_pool_network (
  owner_user_id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  credentials BLOB NOT NULL
) STRICT;
