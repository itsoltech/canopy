-- Adding nullable columns keeps the upgrade independent of transcript size.
ALTER TABLE thread_events ADD COLUMN raw_storage BLOB;
ALTER TABLE thread_events ADD COLUMN raw_bytes INTEGER;
ALTER TABLE thread_events ADD COLUMN raw_images TEXT;
ALTER TABLE thread_replication_content ADD COLUMN original_bytes INTEGER;
ALTER TABLE thread_replication_journal ADD COLUMN original_bytes INTEGER;

-- Only references issued for this thread can supply bytes. Restore the exact
-- stored JSON before applying the existing, event-local payload substitutions.
CREATE VIEW thread_event_storage AS
  SELECT e.thread_id,e.seq,e.payload,e.raw_payload_refs,
    CASE WHEN e.raw_storage IS NULL THEN e.raw ELSE
      canopy_expand_images(CAST(canopy_unpack(e.raw_storage,e.raw_bytes) AS TEXT),e.raw_images,
        CASE WHEN e.raw_images IS NOT NULL THEN (
          SELECT json_group_object(b.sha256,canopy_image_base64(b.data,b.sha256)) FROM blobs b
          WHERE b.sha256 IN (SELECT value->>1 FROM json_each(e.raw_images))
            AND EXISTS (SELECT 1 FROM thread_blobs p WHERE p.thread_id=e.thread_id
              AND p.sha256=b.sha256 AND (p.verified OR p.retained_history))
        ) END)
    END AS raw
  FROM thread_events e;

CREATE VIEW thread_event_sources AS
  SELECT thread_id,seq,thread_event_raw(raw,payload,raw_payload_refs) AS raw FROM thread_event_storage;

-- Stable primary keys survive deletes and offline VACUUM between batches.
CREATE TABLE thread_storage_compaction (
  thread_id TEXT COLLATE NOCASE PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  event_seq INTEGER,
  content_after TEXT,
  journal_epoch TEXT COLLATE NOCASE,
  journal_seq INTEGER NOT NULL DEFAULT 0,
  ready_at TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX thread_storage_ready ON thread_storage_compaction(ready_at,thread_id);

INSERT INTO thread_storage_compaction(thread_id,event_seq,content_after,journal_epoch)
  SELECT id,0,'','' FROM threads WHERE purged_at IS NULL AND deleted_at IS NULL;

-- Delay new work so worker preview claims can commit first. Reused sequences
-- (rewind/import) must also be visited if a scan has passed them.
CREATE TRIGGER thread_storage_enqueue AFTER INSERT ON thread_events
WHEN NEW.kind<>'notice' AND octet_length(NEW.raw)>=1024
BEGIN
  INSERT INTO thread_storage_compaction(thread_id,event_seq,ready_at)
    VALUES(NEW.thread_id,NEW.seq-1,strftime('%Y-%m-%dT%H:%M:%f000Z','now','+1 minute'))
    ON CONFLICT(thread_id) DO UPDATE SET event_seq=excluded.event_seq
      WHERE event_seq IS NULL OR event_seq>excluded.event_seq;
END;

CREATE TRIGGER thread_storage_purge AFTER UPDATE OF purged_at ON threads
WHEN NEW.purged_at IS NOT NULL
BEGIN
  DELETE FROM thread_storage_compaction WHERE thread_id=NEW.id;
END;
