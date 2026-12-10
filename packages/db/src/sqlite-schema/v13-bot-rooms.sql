CREATE TABLE bot_rooms (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT COLLATE NOCASE NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK(last_seq>=0),
  epoch INTEGER NOT NULL DEFAULT 1 CHECK(epoch > 0),
  lead_bot_id TEXT COLLATE NOCASE,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))
) STRICT;
CREATE INDEX bot_rooms_project ON bot_rooms(owner_user_id,project_id,archived);

CREATE TABLE bot_room_members (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  room_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL,
  bot_id TEXT COLLATE NOCASE NOT NULL,
  name TEXT NOT NULL,
  UNIQUE(room_id,epoch,bot_id)
) STRICT;

CREATE TABLE bot_room_discussions (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  room_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('opinions','synthesis','consultation')),
  status TEXT NOT NULL CHECK(status IN ('collecting','synthesizing','completed','partial','stopped')),
  lead_bot_id TEXT COLLATE NOCASE,
  recipient_ids TEXT NOT NULL CHECK(json_valid(recipient_ids)),
  workspace_id TEXT COLLATE NOCASE,
  deadline_ms INTEGER NOT NULL,
  snapshot_revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX bot_room_deadlines ON bot_room_discussions(deadline_ms) WHERE status='collecting';
CREATE INDEX bot_room_discussions_room ON bot_room_discussions(room_id,epoch);

CREATE TABLE bot_room_entries (
  seq INTEGER NOT NULL CHECK(seq>0),
  id TEXT COLLATE NOCASE NOT NULL UNIQUE,
  room_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL,
  discussion_id TEXT COLLATE NOCASE REFERENCES bot_room_discussions(id) ON DELETE CASCADE,
  author_bot_id TEXT COLLATE NOCASE,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  quote_entry_id TEXT COLLATE NOCASE,
  after_collection_closed INTEGER NOT NULL DEFAULT 0 CHECK(after_collection_closed IN (0,1)),
  work_id TEXT COLLATE NOCASE,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now')),
  PRIMARY KEY(room_id,seq)
) STRICT;
CREATE INDEX bot_room_entries_history ON bot_room_entries(room_id,epoch,seq);
CREATE UNIQUE INDEX bot_room_result_revision ON bot_room_entries(work_id,revision) WHERE kind IN ('result','correction');

CREATE TABLE bot_room_jobs (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  discussion_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_discussions(id) ON DELETE CASCADE,
  room_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL,
  membership_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_members(id) ON DELETE CASCADE,
  bot_id TEXT COLLATE NOCASE NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('opinion','lead','consult','synthesis')),
  prompt TEXT NOT NULL,
  through_seq INTEGER NOT NULL,
  snapshot_revision INTEGER NOT NULL DEFAULT 0,
  entry_id TEXT COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','checking','completed','failed','cancelled','expired')),
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now'))
) STRICT;
CREATE UNIQUE INDEX bot_room_participants ON bot_room_jobs(discussion_id,bot_id,role) WHERE role!='synthesis';
CREATE UNIQUE INDEX bot_room_active_synthesis ON bot_room_jobs(discussion_id,snapshot_revision,bot_id)
  WHERE role='synthesis' AND status NOT IN ('failed','cancelled');
CREATE UNIQUE INDEX bot_room_bot_running ON bot_room_jobs(bot_id) WHERE status='running';
CREATE INDEX bot_room_bot_queue ON bot_room_jobs(bot_id,created_at,id) WHERE status='queued';
CREATE INDEX bot_room_queue ON bot_room_jobs(status,created_at,id);
CREATE INDEX bot_room_room_running ON bot_room_jobs(room_id,status);

CREATE TABLE bot_room_snapshots (
  discussion_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_discussions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  sources TEXT NOT NULL CHECK(json_valid(sources)),
  missing TEXT NOT NULL CHECK(json_valid(missing)),
  PRIMARY KEY(discussion_id,revision)
) STRICT;

CREATE TABLE bot_room_requests (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  request_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  room_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  result_id TEXT COLLATE NOCASE NOT NULL,
  PRIMARY KEY(owner_user_id,operation,request_id)
) STRICT;

CREATE TABLE bot_room_harness_runs (
  job_id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  worker_id TEXT COLLATE NOCASE NOT NULL REFERENCES workers(id),
  command_id TEXT COLLATE NOCASE NOT NULL REFERENCES worker_commands(id),
  provider INTEGER NOT NULL DEFAULT 0,
  profile_id TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(items)),
  last_seq INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT NOT NULL DEFAULT '',
  outcome INTEGER,
  interrupt_sent INTEGER NOT NULL DEFAULT 0 CHECK(interrupt_sent IN (0,1))
) STRICT;
CREATE UNIQUE INDEX bot_room_run_command ON bot_room_harness_runs(command_id);

-- Fence the group in the same writer transaction as revocation. A grant restored
-- before the next worker poll must not revive work admitted under the old grant.
CREATE TRIGGER bot_room_member_access_revoked AFTER UPDATE OF configuration,archived_at,deleted_at,moved_to ON bots
WHEN NEW.archived_at IS NOT OLD.archived_at OR NEW.deleted_at IS NOT OLD.deleted_at
  OR NEW.moved_to IS NOT OLD.moved_to OR NEW.configuration->'projectScope' IS NOT OLD.configuration->'projectScope'
BEGIN
  UPDATE bot_room_discussions SET status='stopped'
    WHERE (status IN ('collecting','synthesizing') OR EXISTS (SELECT 1 FROM bot_room_jobs j WHERE j.discussion_id=bot_room_discussions.id AND j.status IN ('running','checking'))) AND (room_id,epoch) IN (
      SELECT r.id,r.epoch FROM bot_rooms r JOIN bot_room_members m ON m.room_id=r.id AND m.epoch=r.epoch
      WHERE m.bot_id=NEW.id AND (NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.moved_to IS NOT NULL
        OR (json_type(NEW.configuration,'$.projectScope') IS NOT NULL
          AND coalesce(NEW.configuration->>'$.projectScope.allProjects',0)!=1
          AND NOT EXISTS (SELECT 1 FROM json_each(NEW.configuration,'$.projectScope.projectIds') g
            WHERE g.value=r.project_id COLLATE NOCASE))));
  UPDATE bot_room_jobs SET status='cancelled',detail='Room member access changed.'
    WHERE status IN ('queued','running','checking') AND discussion_id IN (
      SELECT d.id FROM bot_room_discussions d JOIN bot_room_members m ON m.room_id=d.room_id AND m.epoch=d.epoch
      WHERE d.status='stopped' AND m.bot_id=NEW.id);
END;
CREATE TRIGGER bot_room_project_access_revoked AFTER UPDATE OF archived_at,config_deleted ON projects
WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL) OR (NOT OLD.config_deleted AND NEW.config_deleted)
BEGIN
  UPDATE bot_room_discussions SET status='stopped' WHERE room_id IN (SELECT id FROM bot_rooms WHERE project_id=NEW.id)
    AND status IN ('collecting','synthesizing');
  UPDATE bot_room_jobs SET status='cancelled',detail='Project closed.' WHERE status IN ('queued','running','checking')
    AND room_id IN (SELECT id FROM bot_rooms WHERE project_id=NEW.id);
END;
