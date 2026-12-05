-- Each workspace handoff is tied to the exact room audience and source assignment.
CREATE TABLE bot_room_thread_delegations (
  job_id TEXT PRIMARY KEY NOT NULL REFERENCES bot_room_jobs(id) ON DELETE CASCADE,
  discussion_id TEXT NOT NULL UNIQUE REFERENCES bot_room_discussions(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL UNIQUE REFERENCES threads(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
  settled INTEGER NOT NULL DEFAULT 0 CHECK(settled IN (0,1)),
  report_entry_id TEXT REFERENCES bot_room_entries(id) ON DELETE SET NULL
) STRICT;
CREATE INDEX bot_room_pending_thread_reports ON bot_room_thread_delegations(turn_id) WHERE settled=0;
