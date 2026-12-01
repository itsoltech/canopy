CREATE TABLE canopy_sqlite_counters (
  name TEXT NOT NULL PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value >= 0)
) STRICT;

INSERT INTO canopy_sqlite_counters VALUES ('agent_memory_revision', 0);

CREATE TABLE slack_context_reply_sources (
  route_id TEXT COLLATE NOCASE NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (value, route_id, channel_id, message_id),
  FOREIGN KEY (route_id, channel_id, message_id) REFERENCES slack_channel_context_messages(route_id, channel_id, message_id) ON DELETE CASCADE ON UPDATE CASCADE
) STRICT, WITHOUT ROWID;

CREATE INDEX slack_context_reply_sources_parent ON slack_context_reply_sources (route_id, channel_id, message_id);

CREATE TABLE slack_topics_dependencies (
  route_id TEXT COLLATE NOCASE NOT NULL,
  channel_id TEXT NOT NULL,
  id TEXT COLLATE NOCASE NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (value, route_id, channel_id, id),
  FOREIGN KEY (route_id, channel_id, id) REFERENCES slack_channel_topics(route_id, channel_id, id) ON DELETE CASCADE ON UPDATE CASCADE
) STRICT, WITHOUT ROWID;

CREATE INDEX slack_topics_dependencies_parent ON slack_topics_dependencies (route_id, channel_id, id);

CREATE TABLE thread_transfers_committed_family (
  id TEXT COLLATE NOCASE NOT NULL,
  value TEXT COLLATE NOCASE NOT NULL,
  PRIMARY KEY (value, id),
  FOREIGN KEY (id) REFERENCES thread_transfers(id) ON DELETE CASCADE ON UPDATE CASCADE
) STRICT, WITHOUT ROWID;

CREATE INDEX thread_transfers_committed_family_parent ON thread_transfers_committed_family (id);

CREATE TABLE canopy_slack_topic_keys (
  row_id INTEGER PRIMARY KEY,
  route_id TEXT COLLATE NOCASE NOT NULL,
  channel_id TEXT NOT NULL,
  id TEXT COLLATE NOCASE NOT NULL,
  UNIQUE (route_id, channel_id, id)
) STRICT;

CREATE VIRTUAL TABLE slack_topics_search USING fts5(
  route_id UNINDEXED, channel_id UNINDEXED, id UNINDEXED, content
);

CREATE INDEX computer_thread_snapshot_changes ON computer_thread_changes(owner_user_id,thread_id,entity_kind,entity_id,revision DESC)
WHERE entity_kind IN ('interaction_requests','thread_items');
