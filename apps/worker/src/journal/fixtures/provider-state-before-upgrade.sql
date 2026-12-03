-- Historical worker DDL for the tables and triggers exercised by the upgrade test.
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS codex_cli_homes (session_id TEXT PRIMARY KEY, home TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS open_turns (
  thread_id TEXT NOT NULL,
  turn_id   TEXT NOT NULL,
  service_invocation TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (thread_id, turn_id)
);

CREATE TABLE IF NOT EXISTS turn_harness (
  thread_id     TEXT NOT NULL,
  turn_id       TEXT NOT NULL,
  harness       TEXT NOT NULL,
  transcript    TEXT NOT NULL,
  session_id    TEXT NOT NULL,
  start_offset  INTEGER NOT NULL,
  provider_turn TEXT NOT NULL,
  PRIMARY KEY (thread_id, turn_id)
);

CREATE TABLE IF NOT EXISTS turn_interrupts (
  thread_id TEXT NOT NULL,
  turn_id   TEXT NOT NULL,
  PRIMARY KEY (thread_id, turn_id)
);

CREATE TABLE IF NOT EXISTS codex_session_paths (thread_id TEXT, session_id TEXT, path TEXT NOT NULL, PRIMARY KEY (thread_id, session_id));
CREATE TRIGGER IF NOT EXISTS codex_session_path AFTER INSERT ON turn_harness WHEN new.harness='codex'
BEGIN INSERT OR REPLACE INTO codex_session_paths VALUES (new.thread_id, new.session_id, new.transcript); END;
INSERT OR IGNORE INTO codex_session_paths SELECT thread_id,session_id,transcript FROM turn_harness WHERE harness='codex';
CREATE TABLE IF NOT EXISTS codex_session_history (thread_id TEXT, session_id TEXT, PRIMARY KEY (thread_id, session_id));
CREATE TRIGGER IF NOT EXISTS codex_session_used AFTER INSERT ON turn_harness WHEN new.harness='codex'
BEGIN INSERT OR IGNORE INTO codex_session_history VALUES (new.thread_id, new.session_id); END;
INSERT OR IGNORE INTO codex_session_history SELECT thread_id, session_id FROM turn_harness WHERE harness='codex';

CREATE TABLE IF NOT EXISTS claude_session_homes (thread_id TEXT PRIMARY KEY, home TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS claude_native_homes (
  thread_id TEXT NOT NULL, session_id TEXT NOT NULL, home TEXT NOT NULL, PRIMARY KEY (thread_id, session_id)
);
CREATE TABLE IF NOT EXISTS claude_session_history (
  thread_id TEXT NOT NULL, session_id TEXT NOT NULL, has_history INTEGER NOT NULL,
  PRIMARY KEY (thread_id, session_id)
);
CREATE TABLE IF NOT EXISTS claude_import_homes (
  profile_id TEXT NOT NULL, session_id TEXT NOT NULL, home TEXT NOT NULL,
  PRIMARY KEY (profile_id, session_id)
);
INSERT OR IGNORE INTO claude_session_homes
  SELECT thread_id, transcript FROM turn_harness WHERE harness = 'claude';
INSERT OR IGNORE INTO claude_session_history
  SELECT thread_id, session_id, 1 FROM turn_harness WHERE harness = 'claude';

CREATE TABLE IF NOT EXISTS grok_session_profiles(thread_id TEXT,profile_id TEXT,session_id TEXT,checkpoint TEXT NOT NULL,PRIMARY KEY(thread_id,profile_id,session_id));

CREATE TABLE IF NOT EXISTS native_session_ends (
  thread_id TEXT NOT NULL,harness TEXT NOT NULL,session_id TEXT NOT NULL,turn_ref TEXT NOT NULL,
  PRIMARY KEY(thread_id,harness,session_id)
);

CREATE TABLE IF NOT EXISTS prepared_thread_providers(
    thread_id TEXT NOT NULL, operation_id TEXT NOT NULL, provider INTEGER NOT NULL,
    profile_id TEXT NOT NULL, session_id TEXT NOT NULL, resumed INTEGER NOT NULL, source_seq INTEGER NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0,
    source_binding TEXT NOT NULL, current_session TEXT NOT NULL, transfer_cwd TEXT NOT NULL DEFAULT '', transfer_home TEXT NOT NULL DEFAULT '', PRIMARY KEY(thread_id,operation_id));

CREATE TRIGGER IF NOT EXISTS confirm_transferred_provider AFTER UPDATE OF confirmed ON prepared_thread_providers
    WHEN new.transfer_cwd<>'' AND new.confirmed=1 AND old.confirmed=0 BEGIN
      DELETE FROM native_session_ends WHERE thread_id=new.thread_id;
      DELETE FROM grok_session_profiles WHERE thread_id=new.thread_id;
      INSERT OR REPLACE INTO claude_native_homes SELECT new.thread_id,new.session_id,new.transfer_home
        WHERE new.provider=1 AND new.transfer_home<>'';
      INSERT OR REPLACE INTO claude_session_history SELECT new.thread_id,new.session_id,1 WHERE new.provider=1;
    END;
