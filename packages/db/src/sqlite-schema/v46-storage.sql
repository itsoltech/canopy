-- Both the live execution guard and the eventual cleanup look up one thread.
CREATE INDEX connector_executions_thread ON connector_executions(thread_id,status)
  WHERE thread_id IS NOT NULL;

-- The physical placeholder is never used to detect packed rows. In particular,
-- a literal '{}' from a worker is still an ordinary JSON payload.
CREATE TRIGGER thread_events_payload_insert BEFORE INSERT ON thread_events
WHEN (NEW.payload_storage IS NULL)<>(NEW.payload_bytes IS NULL)
  OR (NEW.payload_storage IS NOT NULL AND (NEW.payload<>'{}' OR NEW.payload_bytes<=length(NEW.payload_storage)
    OR NEW.kind NOT IN ('item_started','item_delta','item_completed')))
BEGIN
  SELECT RAISE(ABORT,'invalid stored event payload');
END;

CREATE TRIGGER thread_events_payload_update BEFORE UPDATE OF payload,payload_storage,payload_bytes,kind ON thread_events
WHEN (NEW.payload_storage IS NULL)<>(NEW.payload_bytes IS NULL)
  OR (NEW.payload_storage IS NOT NULL AND (NEW.payload<>'{}' OR NEW.payload_bytes<=length(NEW.payload_storage)
    OR NEW.kind NOT IN ('item_started','item_delta','item_completed')))
BEGIN
  SELECT RAISE(ABORT,'invalid stored event payload');
END;

DROP VIEW thread_event_sources;
DROP VIEW thread_event_storage;

CREATE VIEW thread_event_payloads AS
  SELECT thread_id,seq,event_id,origin,turn_id,kind,item_id,
    CASE WHEN payload_storage IS NULL THEN payload
      ELSE CAST(canopy_unpack(payload_storage,payload_bytes) AS TEXT) END AS payload,
    raw,occurred_at,recorded_at,raw_payload_refs,raw_storage,raw_bytes,raw_images,payload_bytes
  FROM thread_events;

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
  FROM thread_event_payloads e;

-- Reading an independent raw value must not decompress the payload.
CREATE VIEW thread_event_sources AS
  SELECT thread_id,seq,CASE WHEN raw_payload_refs IS NULL THEN raw
    ELSE thread_event_raw(raw,payload,raw_payload_refs) END AS raw FROM thread_event_storage;

-- Revisit events without rewinding either replication cursor or delaying
-- a thread already queued for work. No walk of the event table on upgrade.
INSERT INTO thread_storage_compaction(thread_id,event_seq)
  SELECT id,0 FROM threads WHERE purged_at IS NULL AND deleted_at IS NULL
  ON CONFLICT(thread_id) DO UPDATE SET event_seq=0;

DROP TRIGGER thread_storage_enqueue;
CREATE TRIGGER thread_storage_enqueue AFTER INSERT ON thread_events
WHEN (NEW.kind<>'notice' AND octet_length(NEW.raw)>=1024)
  OR (NEW.kind IN ('item_started','item_delta','item_completed') AND octet_length(NEW.payload)>=1024)
BEGIN
  INSERT INTO thread_storage_compaction(thread_id,event_seq,ready_at)
    VALUES(NEW.thread_id,NEW.seq-1,strftime('%Y-%m-%dT%H:%M:%f000Z','now','+1 minute'))
    ON CONFLICT(thread_id) DO UPDATE SET event_seq=excluded.event_seq
      WHERE event_seq IS NULL OR event_seq>excluded.event_seq;
END;
