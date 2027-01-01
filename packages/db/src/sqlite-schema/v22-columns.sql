ALTER TABLE thread_events ADD COLUMN raw_storage BLOB;
ALTER TABLE thread_events ADD COLUMN raw_bytes INTEGER;
ALTER TABLE thread_events ADD COLUMN raw_images TEXT;
ALTER TABLE thread_replication_content ADD COLUMN original_bytes INTEGER;
ALTER TABLE thread_replication_journal ADD COLUMN original_bytes INTEGER;
