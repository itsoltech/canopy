import type { Database } from "bun:sqlite";
import { Provider } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import type { JournalError } from "./journal.ts";

export interface StorageCleanupGrant {
  readonly threadId: string;
  readonly provider: number;
  readonly providerProfileId: string;
  readonly providerThreadIds: readonly string[];
  /** Locally resolved store; an empty or unverified home allows platform attachments cleanup only. */
  readonly homePath: string;
}

type Attempt = <A>(operation: string, run: () => A) => Effect.Effect<A, JournalError>;

function migrateCleanupGrants(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS storage_cleanup (
    thread_id TEXT PRIMARY KEY, provider INTEGER NOT NULL, provider_profile_id TEXT NOT NULL,
    provider_thread_ids TEXT NOT NULL, home_path TEXT NOT NULL DEFAULT '', granted_at INTEGER NOT NULL, completed_at INTEGER
  )`);
  const columns = db.query<{ name: string }, []>("PRAGMA table_info(storage_cleanup)").all();

  if (!columns.some((column) => column.name === "home_path"))
    db.exec("ALTER TABLE storage_cleanup ADD COLUMN home_path TEXT NOT NULL DEFAULT ''");

  // Keep the original thread grant readable by older workers. Additional profiles of a permanently
  // purged thread receive independent grants with their own pinned homes and completion times.
  db.exec(`CREATE TABLE IF NOT EXISTS storage_cleanup_scopes (
    thread_id TEXT NOT NULL REFERENCES storage_cleanup(thread_id), provider INTEGER NOT NULL, provider_profile_id TEXT NOT NULL,
    provider_thread_ids TEXT NOT NULL, home_path TEXT NOT NULL, granted_at INTEGER NOT NULL, completed_at INTEGER,
    PRIMARY KEY (thread_id,provider,provider_profile_id)
  )`);

  for (const table of ["storage_cleanup", "storage_cleanup_scopes"]) {
    const fields = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();

    if (!fields.some((field) => field.name === "verified_home"))
      db.exec(`ALTER TABLE ${table} ADD COLUMN verified_home INTEGER NOT NULL DEFAULT 0`);
  }
}

export function storageCleanup(db: Database, attempt: Attempt) {
  migrateCleanupGrants(db);

  const additional = db.query(
    "SELECT 1 FROM storage_cleanup WHERE thread_id=? AND (provider<>? OR provider_profile_id<>?)",
  );

  const grantTable = (table: "storage_cleanup" | "storage_cleanup_scopes") =>
    db.query(`INSERT INTO ${table}(thread_id,provider,provider_profile_id,provider_thread_ids,home_path,granted_at,verified_home)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET provider_thread_ids=excluded.provider_thread_ids,
      verified_home=MAX(excluded.verified_home, CASE WHEN provider_thread_ids=excluded.provider_thread_ids THEN verified_home ELSE 0 END),
      home_path=CASE WHEN home_path<>'' THEN home_path ELSE excluded.home_path END,granted_at=excluded.granted_at,completed_at=NULL
      WHERE home_path='' OR home_path=excluded.home_path`);

  const baseGrant = grantTable("storage_cleanup");
  const extraGrant = grantTable("storage_cleanup_scopes");

  const rows = db.query<
    {
      thread_id: string;
      provider: number;
      provider_profile_id: string;
      provider_thread_ids: string;
      home_path: string;
    },
    []
  >(
    `SELECT thread_id,provider,provider_profile_id,provider_thread_ids,home_path FROM (
      SELECT thread_id,provider,provider_profile_id,provider_thread_ids,home_path,granted_at FROM storage_cleanup WHERE completed_at IS NULL
      UNION ALL
      SELECT thread_id,provider,provider_profile_id,provider_thread_ids,home_path,granted_at FROM storage_cleanup_scopes WHERE completed_at IS NULL
    ) ORDER BY granted_at LIMIT 128`,
  );

  // After a Claude grant completes its private per-session binding can be dropped. The pinned home
  // stays available for replay, and for a later profile grant naming the same native session.
  const pinned = db.query<{ home: string | null }, [string, number, string, string]>(`
    SELECT CASE WHEN count(DISTINCT home_path)=1 THEN min(home_path) END AS home FROM (
      SELECT thread_id,provider,provider_profile_id,provider_thread_ids,home_path FROM storage_cleanup WHERE verified_home=1
      UNION ALL SELECT thread_id,provider,provider_profile_id,provider_thread_ids,home_path FROM storage_cleanup_scopes WHERE verified_home=1
    ) WHERE thread_id=?1 AND provider=?2 AND home_path<>'' AND ((?4='' AND provider_profile_id=?3) OR
      (?4<>'' AND EXISTS (SELECT 1 FROM json_each(provider_thread_ids) WHERE value=?4)))`);

  return {
    pinnedCleanupHome: (thread: string, provider: number, profile: string, session: string) =>
      attempt("pinnedCleanupHome", () => pinned.get(thread, provider, profile, session)?.home ?? undefined),
    hasStorageCleanup: (threadId: string) =>
      attempt(
        "hasStorageCleanup",
        () => db.query("SELECT 1 FROM storage_cleanup WHERE thread_id=?").get(threadId) !== null,
      ),
    grantStorageCleanup: (grant: StorageCleanupGrant, verifiedHome = false) =>
      attempt("grantStorageCleanup", () => {
        const upsert = additional.get(grant.threadId, grant.provider, grant.providerProfileId) ? extraGrant : baseGrant;
        upsert.run(
          grant.threadId,
          grant.provider,
          grant.providerProfileId,
          JSON.stringify(grant.providerThreadIds),
          grant.homePath,
          Date.now(),
          Number(verifiedHome),
        );
      }),
    pendingStorageCleanup: () =>
      attempt("pendingStorageCleanup", () =>
        rows.all().map((r): StorageCleanupGrant => ({
          threadId: r.thread_id,
          provider: r.provider,
          providerProfileId: r.provider_profile_id,
          providerThreadIds: Schema.decodeUnknownSync(Schema.Array(Schema.String))(JSON.parse(r.provider_thread_ids)),
          homePath: r.home_path,
        })),
      ),
    completeStorageCleanup: (grant: StorageCleanupGrant, verifiedHome = false) =>
      attempt(
        "completeStorageCleanup",
        db.transaction(() => {
          const { threadId, provider, providerProfileId } = grant;
          let completed = false;

          for (const table of ["storage_cleanup", "storage_cleanup_scopes"]) {
            const row = db
              .query(
                `UPDATE ${table} SET completed_at=?,verified_home=? WHERE thread_id=? AND provider=? AND provider_profile_id=? AND home_path=? AND provider_thread_ids=? AND completed_at IS NULL`,
              )
              .run(
                Date.now(),
                Number(verifiedHome),
                threadId,
                provider,
                providerProfileId,
                grant.homePath,
                JSON.stringify(grant.providerThreadIds),
              );

            completed ||= row.changes > 0;
          }

          if (!completed) return;

          for (const table of [
            "provider_state",
            "native_goal_resets",
            "codex_session_history",
            "retry_requests",
            "advisor_consultations",
            "prepared_thread_providers",
            "native_session_ends",
            "codex_session_paths",
            "grok_session_profiles",
          ])
            db.query(`DELETE FROM ${table} WHERE thread_id=?`).run(threadId);

          if (provider === Provider.CLAUDE && verifiedHome)
            db.query(
              "DELETE FROM claude_native_homes WHERE thread_id=? AND home=? AND session_id IN (SELECT value FROM json_each(?))",
            ).run(threadId, grant.homePath, JSON.stringify(grant.providerThreadIds));
        }),
      ),
  };
}
