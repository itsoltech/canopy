-- SQLite emulates selected PostgreSQL BEFORE assignments with a same-row UPDATE. The
-- adjustment and its scope roll back together when either the statement or savepoint fails.
CREATE TABLE canopy_replication_adjustments (
  table_name TEXT NOT NULL, entity_id TEXT NOT NULL, reason TEXT NOT NULL,
  PRIMARY KEY(table_name,entity_id,reason)
) STRICT, WITHOUT ROWID;

-- Only row identifiers and the routing decision at the source statement are captured.
-- Resolve joins, purges and dependent turns against the final state before committing.
CREATE TABLE canopy_replication_pending (
  id INTEGER PRIMARY KEY,
  action TEXT NOT NULL CHECK(action IN ('metadata','thread','child','controls','dependency','bot_view')),
  thread_id TEXT,
  owner_user_id TEXT,
  kind TEXT NOT NULL,
  entity_id TEXT,
  related_id TEXT
) STRICT;

CREATE TRIGGER canopy_replication_immediate AFTER INSERT ON canopy_replication_pending
WHEN NOT canopy_defer_replication()
BEGIN DELETE FROM canopy_replication_pending WHERE id=NEW.id; END;

CREATE VIEW canopy_replication_publish(owner_user_id,thread_id,kind,entity_id) AS SELECT NULL,NULL,NULL,NULL WHERE 0;
CREATE TRIGGER canopy_replication_publish_row INSTEAD OF INSERT ON canopy_replication_publish
BEGIN
  INSERT INTO computer_thread_clock(owner_user_id,revision) VALUES(NEW.owner_user_id,1)
    ON CONFLICT(owner_user_id) DO UPDATE SET revision=revision+1;
  INSERT INTO computer_thread_changes(owner_user_id,revision,thread_id,entity_kind,entity_id)
    SELECT owner_user_id,revision,NEW.thread_id,NEW.kind,NEW.entity_id FROM computer_thread_clock
    WHERE owner_user_id=NEW.owner_user_id;
END;

CREATE TRIGGER canopy_replication_owner_metadata AFTER DELETE ON canopy_replication_pending WHEN OLD.action='metadata'
BEGIN
  INSERT INTO canopy_replication_publish SELECT id,NULL,OLD.kind,OLD.entity_id FROM users ORDER BY id;
END;

CREATE TRIGGER canopy_replication_thread_change AFTER DELETE ON canopy_replication_pending WHEN OLD.action='thread'
BEGIN
  INSERT INTO canopy_replication_publish VALUES(OLD.owner_user_id,OLD.thread_id,OLD.kind,OLD.entity_id);
END;

CREATE TRIGGER canopy_replication_child_change AFTER DELETE ON canopy_replication_pending WHEN OLD.action='child'
BEGIN
  INSERT INTO canopy_replication_publish SELECT owner_user_id,id,OLD.kind,OLD.entity_id
    FROM threads WHERE id=OLD.thread_id AND purged_at IS NULL;
END;

CREATE TRIGGER canopy_replication_controls_change AFTER DELETE ON canopy_replication_pending WHEN OLD.action='controls'
BEGIN
  INSERT INTO canopy_replication_publish SELECT owner_user_id,id,OLD.kind,NULL
    FROM threads WHERE id=OLD.thread_id AND owner_user_id=OLD.owner_user_id AND deleted_at IS NULL;
END;
