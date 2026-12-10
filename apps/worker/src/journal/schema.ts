import { Database } from "bun:sqlite";
import { installProviderState } from "./provider-state-schema.ts";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS thread_seq (thread_id TEXT PRIMARY KEY, last_seq INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS events (
    thread_id   TEXT NOT NULL,
    journal_seq INTEGER NOT NULL,
    event_id    TEXT NOT NULL UNIQUE,
    payload     BLOB NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (thread_id, journal_seq)
  );
  CREATE TABLE IF NOT EXISTS processed_commands (
    command_id   TEXT PRIMARY KEY,
    result       BLOB NOT NULL,
    processed_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS processed_commands_age ON processed_commands (processed_at);
  CREATE TABLE IF NOT EXISTS background_tasks (
    thread_id TEXT NOT NULL,
    item_id   TEXT NOT NULL,
    item      BLOB NOT NULL,
    PRIMARY KEY (thread_id, item_id)
  );
  CREATE TABLE IF NOT EXISTS open_turns (
    thread_id TEXT NOT NULL,
    turn_id   TEXT NOT NULL,
    service_invocation TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (thread_id, turn_id)
  );
  CREATE TABLE IF NOT EXISTS started_turns (
    thread_id TEXT NOT NULL,
    turn_id   TEXT NOT NULL,
    PRIMARY KEY (thread_id, turn_id)
  );
  INSERT OR IGNORE INTO started_turns SELECT thread_id, turn_id FROM open_turns;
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
  CREATE TABLE IF NOT EXISTS turn_items (
    thread_id TEXT NOT NULL,
    turn_id   TEXT NOT NULL,
    item_id   TEXT NOT NULL,
    item      BLOB NOT NULL,
    done      INTEGER NOT NULL,
    PRIMARY KEY (thread_id, item_id)
  );
`;

export function openJournal(path: string): Database {
  const db = new Database(path, { create: true, strict: true });

  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = FULL");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    installProviderState(db);
    db.query("INSERT OR IGNORE INTO meta (key, value) VALUES ('journal_id', $id)").run({ id: Bun.randomUUIDv7() });

    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
