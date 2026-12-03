import type { Database } from "bun:sqlite";
import type { FieldStorage } from "./provider-state-storage.ts";

// Keep each historical field in its original rows. Rollback binaries, transfer triggers and
// cleanup transactions must all observe the same bindings, including deletions.
export const legacyProviderFields: readonly (FieldStorage & { provider: string; key: string })[] = [
  { provider: "codex", key: "cliHome", table: "codex_cli_homes", columns: ["session_id"], value: "home" },
  { provider: "codex", key: "history", table: "codex_session_history", columns: ["thread_id", "session_id"] },
  { provider: "codex", key: "path", table: "codex_session_paths", columns: ["thread_id", "session_id"], value: "path" },
  { provider: "claude", key: "threadHome", table: "claude_session_homes", columns: ["thread_id"], value: "home" },
  {
    provider: "claude",
    key: "nativeHome",
    table: "claude_native_homes",
    columns: ["thread_id", "session_id"],
    value: "home",
  },
  {
    provider: "claude",
    key: "importHome",
    table: "claude_import_homes",
    columns: ["profile_id", "session_id"],
    value: "home",
  },
  {
    provider: "claude",
    key: "history",
    table: "claude_session_history",
    columns: ["thread_id", "session_id"],
    value: "has_history",
  },
  {
    provider: "grok",
    key: "checkpoint",
    table: "grok_session_profiles",
    columns: ["thread_id", "profile_id", "session_id"],
    value: "checkpoint",
  },
];

function installStateOwnership(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS provider_state (
        provider TEXT NOT NULL, key TEXT NOT NULL, scope TEXT NOT NULL, value ANY NOT NULL,
        thread_id TEXT, clear_on_transfer INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(provider,key,scope)
      ) STRICT, WITHOUT ROWID;`);
  const columns = db.query<{ name: string }, []>("PRAGMA table_info(provider_state)").all();

  if (!columns.some((column) => column.name === "thread_id"))
    db.exec("ALTER TABLE provider_state ADD COLUMN thread_id TEXT");

  if (!columns.some((column) => column.name === "clear_on_transfer"))
    // Replace the draft triggers: a harness UPSERT can override INSERT OR REPLACE in an UPDATE trigger.
    db.exec(`ALTER TABLE provider_state ADD COLUMN clear_on_transfer INTEGER NOT NULL DEFAULT 0;
      DROP TRIGGER IF EXISTS claude_harness_started;
      DROP TRIGGER IF EXISTS claude_harness_updated;`);
  db.exec(
    "CREATE INDEX IF NOT EXISTS provider_state_thread ON provider_state(thread_id,clear_on_transfer) WHERE thread_id IS NOT NULL",
  );
}

export function installProviderState(db: Database) {
  db.transaction(() => {
    installStateOwnership(db);
    db.exec(`CREATE TABLE IF NOT EXISTS codex_cli_homes (session_id TEXT PRIMARY KEY, home TEXT NOT NULL);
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

      CREATE TRIGGER IF NOT EXISTS claude_harness_started AFTER INSERT ON turn_harness WHEN new.harness='claude' BEGIN
        INSERT INTO claude_session_history VALUES (new.thread_id,new.session_id,1)
          ON CONFLICT(thread_id,session_id) DO UPDATE SET has_history=1;
      END;
      CREATE TRIGGER IF NOT EXISTS claude_harness_updated AFTER UPDATE ON turn_harness WHEN new.harness='claude' BEGIN
        INSERT INTO claude_session_history VALUES (new.thread_id,new.session_id,1)
          ON CONFLICT(thread_id,session_id) DO UPDATE SET has_history=1;
      END;`);
  }).immediate();
}
