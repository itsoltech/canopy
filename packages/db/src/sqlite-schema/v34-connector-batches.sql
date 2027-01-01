-- Local journal. Each attempt binds its preview and progress to a specific bot tool call.
CREATE TABLE bot_connector_batches (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  bot_id TEXT COLLATE NOCASE NOT NULL,
  account_id TEXT COLLATE NOCASE NOT NULL,
  account_revision TEXT NOT NULL,
  operation TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  items_json TEXT NOT NULL CHECK (json_valid(items_json) AND json_type(items_json)='array' AND json_array_length(items_json) BETWEEN 1 AND 50),
  call_id TEXT COLLATE NOCASE NOT NULL UNIQUE CHECK (canopy_uuid(call_id)),
  plan_json TEXT CHECK (plan_json IS NULL OR (json_valid(plan_json) AND json_type(plan_json)='array')),
  needs_decision INTEGER NOT NULL DEFAULT 0 CHECK (needs_decision IN (0,1)),
  generation INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')) CHECK (canopy_timestamp(created_at,6)),
  FOREIGN KEY (owner_user_id,bot_id) REFERENCES bots(owner_user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (owner_user_id,account_id) REFERENCES connector_accounts(owner_user_id,id) ON DELETE CASCADE,
  UNIQUE (bot_id,account_id,fingerprint)
) STRICT;

CREATE INDEX bot_connector_batches_recent ON bot_connector_batches(bot_id,created_at DESC);
CREATE INDEX bot_connector_batches_account ON bot_connector_batches(owner_user_id,account_id);
