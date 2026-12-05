CREATE TABLE finish_policies (
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('bot','project','room')),
  scope_id TEXT COLLATE NOCASE NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('off','shadow','findings','correct','continue','inherit')),
  changed_ms INTEGER NOT NULL,
  PRIMARY KEY(owner_user_id,kind,scope_id)
) STRICT;

CREATE TABLE finish_checks (
  id TEXT NOT NULL PRIMARY KEY,
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('bot','room','thread')),
  scope_id TEXT COLLATE NOCASE NOT NULL,
  source_id TEXT COLLATE NOCASE NOT NULL,
  actor_id TEXT COLLATE NOCASE NOT NULL,
  project_id TEXT COLLATE NOCASE,
  mode TEXT NOT NULL CHECK(mode IN ('shadow','findings','correct','continue')),
  policy_changed_ms INTEGER NOT NULL DEFAULT 0,
  packet_version INTEGER NOT NULL DEFAULT 1,
  created_ms INTEGER NOT NULL,
  deadline_ms INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','checking','reacting','finished','cancelled')),
  digest TEXT NOT NULL DEFAULT '',
  eligible INTEGER CHECK(eligible IN (0,1)),
  suggested_action TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  evidence_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(evidence_ids)),
  verdict TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL DEFAULT '',
  requirement TEXT NOT NULL DEFAULT '',
  gap TEXT NOT NULL DEFAULT '',
  reaction TEXT NOT NULL DEFAULT '',
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  generation_started INTEGER NOT NULL DEFAULT 0 CHECK(generation_started IN (0,1)),
  tokens INTEGER,
  cost_usd REAL,
  UNIQUE(owner_user_id,kind,source_id,actor_id)
) STRICT;

CREATE INDEX finish_checks_due ON finish_checks(owner_user_id,state,deadline_ms)
  WHERE state IN ('queued','checking','reacting');
CREATE INDEX finish_checks_scope ON finish_checks(owner_user_id,scope_id,created_ms DESC);
-- Separate from source diagnostics so a reset, revocation or retention purge cannot renew today's credits.
CREATE TABLE finish_budget_reservations (
  id TEXT NOT NULL PRIMARY KEY,
  owner_user_id TEXT COLLATE NOCASE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('project','bot')),
  scope_id TEXT COLLATE NOCASE NOT NULL,
  day_ms INTEGER NOT NULL,
  tokens INTEGER NOT NULL CHECK(tokens>=0),
  settled INTEGER NOT NULL DEFAULT 0 CHECK(settled IN (0,1))
) STRICT;
CREATE INDEX finish_budget_day ON finish_budget_reservations(owner_user_id,day_ms,scope_kind,scope_id);


CREATE TRIGGER finish_bot_removed AFTER DELETE ON bots BEGIN
  DELETE FROM finish_checks WHERE actor_id=OLD.id AND kind IN ('bot','room');
  DELETE FROM finish_policies WHERE kind='bot' AND scope_id=OLD.id;
END;
CREATE TRIGGER finish_project_removed AFTER DELETE ON projects BEGIN
  DELETE FROM finish_checks WHERE project_id=OLD.id;
  DELETE FROM finish_policies WHERE kind='project' AND scope_id=OLD.id;
END;
CREATE TRIGGER finish_room_removed AFTER DELETE ON bot_rooms BEGIN
  DELETE FROM finish_checks WHERE kind='room' AND scope_id=OLD.id;
  DELETE FROM finish_policies WHERE kind='room' AND scope_id=OLD.id;
END;
CREATE TRIGGER finish_thread_removed AFTER DELETE ON threads BEGIN
  DELETE FROM finish_checks WHERE kind='thread' AND actor_id=OLD.id;
END;
CREATE TRIGGER finish_bot_turn_removed AFTER DELETE ON bot_turns BEGIN
  DELETE FROM finish_checks WHERE kind='bot' AND source_id=OLD.id;
END;
CREATE TRIGGER finish_thread_turn_removed AFTER DELETE ON turns BEGIN
  DELETE FROM finish_checks WHERE kind='thread' AND source_id=OLD.id;
END;
CREATE TRIGGER finish_room_job_removed AFTER DELETE ON bot_room_jobs BEGIN
  DELETE FROM finish_checks WHERE kind='room' AND source_id=OLD.id;
END;

CREATE TRIGGER finish_bot_reset AFTER UPDATE OF history_generation ON bots
WHEN NEW.history_generation<>OLD.history_generation BEGIN
  DELETE FROM finish_checks WHERE kind='bot' AND scope_id=NEW.id;
END;
CREATE TRIGGER finish_room_epoch AFTER UPDATE OF epoch ON bot_rooms WHEN NEW.epoch<>OLD.epoch BEGIN
  DELETE FROM finish_checks WHERE kind='room' AND scope_id=NEW.id;
END;

CREATE TRIGGER finish_bot_retired AFTER UPDATE OF deleted_at,moved_to ON bots
WHEN NEW.deleted_at IS NOT NULL OR NEW.moved_to IS NOT NULL BEGIN
  DELETE FROM finish_checks WHERE actor_id=NEW.id AND kind IN ('bot','room');
END;
CREATE TRIGGER finish_thread_retired AFTER UPDATE OF deleted_at,moved_to ON threads
WHEN NEW.deleted_at IS NOT NULL OR NEW.moved_to IS NOT NULL BEGIN
  DELETE FROM finish_checks WHERE kind='thread' AND actor_id=NEW.id;
END;
