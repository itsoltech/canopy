CREATE TABLE release_plans (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  revision TEXT NOT NULL CHECK (canopy_uuid(revision)),
  updated_ms INTEGER NOT NULL,
  confirmed_ms INTEGER,
  UNIQUE (owner_user_id, id)
) STRICT;

CREATE INDEX release_plans_owner ON release_plans (owner_user_id, updated_ms DESC, id DESC);

-- Keep a condition when its source disappears. Never persist an answer or even its title here.
CREATE TABLE release_conditions (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (canopy_uuid(id)),
  owner_user_id TEXT COLLATE NOCASE NOT NULL,
  release_id TEXT COLLATE NOCASE NOT NULL,
  project_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(project_id)),
  thread_id TEXT COLLATE NOCASE NOT NULL CHECK (canopy_uuid(thread_id)),
  requirement TEXT NOT NULL CHECK (length(trim(requirement)) BETWEEN 1 AND 500),
  blocker TEXT NOT NULL DEFAULT '' CHECK (length(blocker)<=500),
  turn_id TEXT COLLATE NOCASE,
  item_id TEXT,
  evidence_seq INTEGER,
  source_deleted INTEGER NOT NULL DEFAULT 0 CHECK (source_deleted IN (0,1)),
  evidence_deleted INTEGER NOT NULL DEFAULT 0 CHECK (evidence_deleted IN (0,1)),
  FOREIGN KEY (owner_user_id, release_id) REFERENCES release_plans(owner_user_id,id) ON DELETE CASCADE,
  CHECK ((turn_id IS NULL AND item_id IS NULL AND evidence_seq IS NULL) OR
    (turn_id IS NOT NULL AND canopy_uuid(turn_id) AND item_id IS NOT NULL AND evidence_seq IS NOT NULL))
) STRICT;

CREATE INDEX release_conditions_plan ON release_conditions (owner_user_id,release_id,id);
CREATE INDEX release_conditions_thread ON release_conditions (thread_id,item_id);
CREATE INDEX release_conditions_project ON release_conditions (project_id);

CREATE TRIGGER release_condition_owner_insert BEFORE INSERT ON release_conditions
WHEN NOT EXISTS (SELECT 1 FROM threads t JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
  WHERE t.owner_user_id=NEW.owner_user_id AND t.id=NEW.thread_id AND t.project_id=NEW.project_id)
BEGIN
  SELECT RAISE(ABORT, 'release_condition_owner');
END;

CREATE TRIGGER release_condition_owner_update BEFORE UPDATE OF owner_user_id,project_id,thread_id ON release_conditions
WHEN NOT EXISTS (SELECT 1 FROM threads t JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
  WHERE t.owner_user_id=NEW.owner_user_id AND t.id=NEW.thread_id AND t.project_id=NEW.project_id)
BEGIN
  SELECT RAISE(ABORT, 'release_condition_owner');
END;

-- A new turn, even one later rewound, ends the owner's previous decision.
CREATE TRIGGER release_turn_added AFTER INSERT ON turns
BEGIN
  UPDATE release_plans SET confirmed_ms=NULL, revision=canopy_random_uuid()
  WHERE id IN (SELECT release_id FROM release_conditions WHERE thread_id=NEW.thread_id) AND confirmed_ms IS NOT NULL;
END;

CREATE TRIGGER release_thread_changed AFTER UPDATE OF archived_at,deleted_at,moved_to,project_id,owner_user_id,
    worker_id,memory_audience,rewind_pending_id,transfer_pending_id ON threads
WHEN NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.moved_to IS NOT NULL
  OR NEW.rewind_pending_id IS NOT NULL OR NEW.transfer_pending_id IS NOT NULL
  OR OLD.project_id<>NEW.project_id OR OLD.owner_user_id<>NEW.owner_user_id
  OR OLD.worker_id IS NOT NEW.worker_id OR OLD.memory_audience<>NEW.memory_audience
BEGIN
  UPDATE release_plans SET confirmed_ms=NULL, revision=canopy_random_uuid()
  WHERE id IN (SELECT release_id FROM release_conditions WHERE thread_id=OLD.id);
END;

CREATE TRIGGER release_worker_changed AFTER UPDATE OF archived_at,revoked_at,owner_user_id ON workers
WHEN NEW.archived_at IS NOT NULL OR NEW.revoked_at IS NOT NULL OR OLD.owner_user_id IS NOT NEW.owner_user_id
BEGIN
  UPDATE release_plans SET confirmed_ms=NULL, revision=canopy_random_uuid()
  WHERE id IN (SELECT c.release_id FROM release_conditions c JOIN threads t ON t.id=c.thread_id
    WHERE t.worker_id=OLD.id);
END;

CREATE TRIGGER release_project_changed AFTER UPDATE OF archived_at,owner_user_id ON projects
WHEN NEW.archived_at IS NOT NULL OR OLD.owner_user_id<>NEW.owner_user_id
BEGIN
  UPDATE release_plans SET confirmed_ms=NULL, revision=canopy_random_uuid()
  WHERE id IN (SELECT release_id FROM release_conditions WHERE project_id=OLD.id);
END;

-- Undoing a transcript import can recreate a source with the same IDs and sequences.
CREATE TRIGGER release_thread_removed AFTER DELETE ON threads
BEGIN
  UPDATE release_conditions SET source_deleted=1 WHERE thread_id=OLD.id;
END;

CREATE TRIGGER release_answer_removed AFTER DELETE ON thread_items
WHEN OLD.type='agent_message'
BEGIN
  UPDATE release_conditions SET evidence_deleted=1 WHERE thread_id=OLD.thread_id AND item_id=OLD.item_id;
END;

CREATE TRIGGER release_answer_changed AFTER UPDATE OF last_seq,turn_id,content,status,type,parent_item_id,first_seq ON thread_items
WHEN OLD.type='agent_message' AND OLD.status='completed'
  AND (OLD.last_seq<>NEW.last_seq OR OLD.turn_id IS NOT NEW.turn_id OR OLD.content<>NEW.content OR OLD.status<>NEW.status
    OR OLD.type<>NEW.type OR OLD.parent_item_id IS NOT NEW.parent_item_id OR OLD.first_seq<>NEW.first_seq)
BEGIN
  UPDATE release_conditions SET evidence_deleted=1 WHERE thread_id=OLD.thread_id AND item_id=OLD.item_id;
END;

CREATE TRIGGER release_source_removed AFTER UPDATE OF source_deleted,evidence_deleted ON release_conditions
WHEN NEW.source_deleted>OLD.source_deleted OR NEW.evidence_deleted>OLD.evidence_deleted
BEGIN
  UPDATE release_plans SET confirmed_ms=NULL, revision=canopy_random_uuid()
  WHERE id=NEW.release_id AND owner_user_id=NEW.owner_user_id;
END;
