CREATE TABLE room_materials (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  room_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL,
  entry_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_entries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('attachment','operation')),
  source_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(source_id)),
  source_revision TEXT NOT NULL,
  fields TEXT NOT NULL CHECK (json_valid(fields) AND json_type(fields)='array'),
  revoked_at TEXT,
  UNIQUE (entry_id,kind,source_id)
) STRICT;

CREATE INDEX room_materials_source ON room_materials (kind,source_id) WHERE revoked_at IS NULL;

CREATE TABLE room_material_reads (
  job_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  material_id TEXT COLLATE NOCASE NOT NULL REFERENCES room_materials(id),
  PRIMARY KEY (job_id,material_id)
) STRICT;
