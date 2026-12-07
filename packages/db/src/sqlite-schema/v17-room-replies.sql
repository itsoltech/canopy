ALTER TABLE bot_room_discussions
  ADD COLUMN max_follow_up_turns INTEGER NOT NULL DEFAULT 0 CHECK(max_follow_up_turns BETWEEN 0 AND 24);

ALTER TABLE bot_room_harness_runs RENAME TO bot_room_harness_runs_v16;
ALTER TABLE room_material_reads RENAME TO room_material_reads_v16;
ALTER TABLE bot_room_thread_delegations RENAME TO bot_room_thread_delegations_v16;
DROP TRIGGER finish_room_job_removed;
DROP TRIGGER bot_room_member_access_revoked;
ALTER TABLE bot_room_jobs RENAME TO bot_room_jobs_v16;

CREATE TABLE bot_room_jobs (
  id TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  discussion_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_discussions(id) ON DELETE CASCADE,
  room_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL,
  membership_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_members(id) ON DELETE CASCADE,
  bot_id TEXT COLLATE NOCASE NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('opinion','lead','consult','synthesis','reply')),
  prompt TEXT NOT NULL,
  through_seq INTEGER NOT NULL,
  snapshot_revision INTEGER NOT NULL DEFAULT 0,
  reply_budget INTEGER NOT NULL DEFAULT 0 CHECK(reply_budget>=0),
  entry_id TEXT COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','checking','completed','failed','cancelled','expired')),
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z','now'))
) STRICT;

INSERT INTO bot_room_jobs(id,discussion_id,room_id,epoch,membership_id,bot_id,role,prompt,through_seq,snapshot_revision,reply_budget,entry_id,status,detail,created_at)
  SELECT id,discussion_id,room_id,epoch,membership_id,bot_id,role,prompt,through_seq,snapshot_revision,0,entry_id,status,detail,created_at
  FROM bot_room_jobs_v16;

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
INSERT INTO bot_room_harness_runs(job_id,worker_id,command_id,provider,profile_id,model,items,last_seq,journal_id,outcome,interrupt_sent)
  SELECT job_id,worker_id,command_id,provider,profile_id,model,items,last_seq,journal_id,outcome,interrupt_sent
  FROM bot_room_harness_runs_v16;
DROP TABLE bot_room_harness_runs_v16;
CREATE UNIQUE INDEX bot_room_run_command ON bot_room_harness_runs(command_id);

CREATE TABLE room_material_reads (
  job_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  material_id TEXT COLLATE NOCASE NOT NULL REFERENCES room_materials(id),
  PRIMARY KEY (job_id,material_id)
) STRICT;
INSERT INTO room_material_reads(job_id,material_id)
  SELECT job_id,material_id FROM room_material_reads_v16;
DROP TABLE room_material_reads_v16;

CREATE TABLE bot_room_thread_delegations (
  job_id TEXT PRIMARY KEY NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  discussion_id TEXT NOT NULL UNIQUE REFERENCES bot_room_discussions(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL UNIQUE REFERENCES threads(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
  settled INTEGER NOT NULL DEFAULT 0 CHECK(settled IN (0,1)),
  report_entry_id TEXT REFERENCES bot_room_entries(id) ON DELETE SET NULL
) STRICT;
INSERT INTO bot_room_thread_delegations(job_id,discussion_id,thread_id,turn_id,settled,report_entry_id)
  SELECT job_id,discussion_id,thread_id,turn_id,settled,report_entry_id FROM bot_room_thread_delegations_v16;
DROP TABLE bot_room_thread_delegations_v16;
CREATE INDEX bot_room_pending_thread_reports ON bot_room_thread_delegations(turn_id) WHERE settled=0;

DROP TABLE bot_room_jobs_v16;

CREATE UNIQUE INDEX bot_room_participants ON bot_room_jobs(discussion_id,bot_id,role) WHERE role IN ('opinion','lead','consult');
CREATE UNIQUE INDEX bot_room_queued_reply ON bot_room_jobs(discussion_id,bot_id) WHERE role='reply' AND status='queued';
CREATE UNIQUE INDEX bot_room_active_synthesis ON bot_room_jobs(discussion_id,snapshot_revision,bot_id)
  WHERE role='synthesis' AND status NOT IN ('failed','cancelled');
CREATE UNIQUE INDEX bot_room_bot_running ON bot_room_jobs(bot_id) WHERE status='running';
CREATE INDEX bot_room_bot_queue ON bot_room_jobs(bot_id,created_at,id) WHERE status='queued';
CREATE INDEX bot_room_queue ON bot_room_jobs(status,created_at,id);
CREATE INDEX bot_room_room_running ON bot_room_jobs(room_id,status);

CREATE TRIGGER finish_room_job_removed AFTER DELETE ON bot_room_jobs BEGIN
  DELETE FROM finish_checks WHERE kind='room' AND source_id=OLD.id;
END;

CREATE TRIGGER bot_room_member_access_revoked AFTER UPDATE OF archived_at,deleted_at,moved_to ON bots
WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  OR (OLD.moved_to IS NULL AND NEW.moved_to IS NOT NULL)
BEGIN
  UPDATE bot_room_discussions SET status='stopped'
    WHERE (status IN ('collecting','synthesizing') OR EXISTS (
      SELECT 1 FROM bot_room_jobs j WHERE j.discussion_id=bot_room_discussions.id AND j.status IN ('running','checking')
    )) AND (room_id,epoch) IN (
      SELECT r.id,r.epoch FROM bot_rooms r JOIN bot_room_members m ON m.room_id=r.id AND m.epoch=r.epoch
      WHERE m.bot_id=NEW.id AND r.owner_user_id=NEW.owner_user_id);
  UPDATE bot_room_jobs SET status='cancelled',detail='Group member access changed.'
    WHERE status IN ('queued','running','checking') AND discussion_id IN (
      SELECT d.id FROM bot_room_discussions d JOIN bot_room_members m ON m.room_id=d.room_id AND m.epoch=d.epoch
      JOIN bot_rooms r ON r.id=d.room_id WHERE d.status='stopped' AND m.bot_id=NEW.id AND r.owner_user_id=NEW.owner_user_id);
END;

CREATE TABLE bot_room_reply_intents (
  job_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  target_bot_id TEXT COLLATE NOCASE NOT NULL,
  PRIMARY KEY(job_id,target_bot_id)
) STRICT;

CREATE TABLE bot_room_reply_triggers (
  job_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  source_entry_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_entries(id) ON DELETE CASCADE,
  source_job_id TEXT COLLATE NOCASE NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  PRIMARY KEY(job_id,source_entry_id)
) STRICT;
