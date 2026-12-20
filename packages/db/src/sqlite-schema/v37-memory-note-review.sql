-- An owner must explicitly opt in, independently of learning from thread messages.
CREATE TABLE memory_note_reviews (
  owner_user_id TEXT COLLATE NOCASE PRIMARY KEY REFERENCES memory_reflection_settings(owner_user_id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  thread_history INTEGER NOT NULL DEFAULT 0 CHECK (thread_history IN (0,1) AND thread_history<=enabled),
  state TEXT NOT NULL DEFAULT '' CHECK (state IN ('','running','unavailable','completed','empty')),
  last_run_at TEXT CHECK (last_run_at IS NULL OR canopy_timestamp(last_run_at,6)),
  next_run_at TEXT CHECK (next_run_at IS NULL OR canopy_timestamp(next_run_at,6)),
  cursor_scope TEXT NOT NULL DEFAULT '',
  cursor_id TEXT COLLATE NOCASE NOT NULL DEFAULT '',
  total INTEGER NOT NULL DEFAULT 0 CHECK (total>=0),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked>=0),
  skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped>=0),
  failed INTEGER NOT NULL DEFAULT 0 CHECK (failed>=0)
) STRICT;

-- The cursor advances with the reservation. An expired lease never resends a potentially billed batch.
CREATE TABLE memory_note_review_runs (
  id TEXT COLLATE NOCASE PRIMARY KEY CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES memory_note_reviews(owner_user_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL CHECK (canopy_timestamp(created_at,6)),
  lease_until TEXT CHECK (lease_until IS NULL OR canopy_timestamp(lease_until,6)),
  size INTEGER NOT NULL CHECK (size>0)
) STRICT;
CREATE UNIQUE INDEX memory_note_review_active ON memory_note_review_runs(owner_user_id) WHERE lease_until IS NOT NULL;
CREATE INDEX memory_note_review_usage ON memory_note_review_runs(owner_user_id,created_at);

CREATE UNIQUE INDEX agent_memory_notes_identity ON agent_memory_notes(owner_user_id,scope_key,id);

CREATE TABLE memory_note_suggestions (
  id TEXT COLLATE NOCASE PRIMARY KEY CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  scope_key TEXT NOT NULL,
  note_id TEXT COLLATE NOCASE NOT NULL,
  note_revision INTEGER NOT NULL CHECK (note_revision>0),
  evidence_id TEXT COLLATE NOCASE,
  evidence_revision INTEGER,
  evidence_ms INTEGER,
  -- Keep only references and a range in the original message. Never cache the transcript here.
  history_turn_id TEXT COLLATE NOCASE REFERENCES turns(id) ON DELETE CASCADE,
  history_hash TEXT,
  quote_start INTEGER,
  quote_length INTEGER,
  action TEXT NOT NULL CHECK (action IN ('update','shorten','clarify','delete')),
  reason TEXT NOT NULL,
  proposed_body TEXT NOT NULL,
  dismissed INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0,1)),
  CHECK (evidence_id IS NOT note_id AND (evidence_id IS NULL)=(evidence_revision IS NULL)),
  CHECK (action<>'update' OR evidence_id IS NOT NULL OR history_turn_id IS NOT NULL),
  CHECK ((history_turn_id IS NULL AND history_hash IS NULL AND quote_start IS NULL AND quote_length IS NULL)
    OR (history_turn_id IS NOT NULL AND evidence_id IS NULL AND history_hash IS NOT NULL
      AND quote_start IS NOT NULL AND quote_start>=0 AND quote_length IS NOT NULL AND quote_length BETWEEN 1 AND 480)),
  CHECK (dismissed OR (length(reason)>0 AND (proposed_body='')=(action='delete'))),
  FOREIGN KEY (owner_user_id,scope_key,note_id) REFERENCES agent_memory_notes(owner_user_id,scope_key,id) ON DELETE CASCADE,
  FOREIGN KEY (owner_user_id,scope_key,evidence_id) REFERENCES agent_memory_notes(owner_user_id,scope_key,id) ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX memory_note_suggestion_pending ON memory_note_suggestions(note_id) WHERE NOT dismissed;
CREATE INDEX memory_note_suggestions_target ON memory_note_suggestions(note_id);
CREATE INDEX memory_note_suggestions_evidence ON memory_note_suggestions(evidence_id);
CREATE INDEX memory_note_suggestions_turn ON memory_note_suggestions(history_turn_id) WHERE history_turn_id IS NOT NULL;
CREATE INDEX memory_note_suggestions_owner ON memory_note_suggestions(owner_user_id,dismissed,id);

CREATE TRIGGER memory_note_suggestions_changed AFTER UPDATE OF revision ON agent_memory_notes
WHEN OLD.revision<>NEW.revision
BEGIN
  DELETE FROM memory_note_suggestions WHERE note_id=OLD.id OR evidence_id=OLD.id;
END;

CREATE TRIGGER memory_review_history_rewind AFTER UPDATE OF rewind_id ON turns
WHEN NEW.rewind_id IS NOT NULL
BEGIN
  DELETE FROM memory_note_suggestions WHERE history_turn_id=NEW.id OR
    (history_turn_id IS NOT NULL AND note_id IN (SELECT id FROM agent_memory_notes WHERE source_turn_id=NEW.id));
END;

CREATE TRIGGER memory_review_history_removed AFTER UPDATE OF deleted_at,moved_to,memory_audience,project_id,worker_id ON threads
WHEN NEW.deleted_at IS NOT NULL OR NEW.moved_to IS NOT NULL OR NEW.memory_audience<>''
  OR OLD.project_id<>NEW.project_id OR OLD.worker_id IS NOT NEW.worker_id
BEGIN
  DELETE FROM memory_note_suggestions WHERE history_turn_id IS NOT NULL AND
    (history_turn_id IN (SELECT id FROM turns WHERE thread_id=NEW.id)
      OR note_id IN (SELECT id FROM agent_memory_notes WHERE source_kind='thread' AND source_id=NEW.id));
END;
