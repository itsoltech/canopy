import { Database } from "bun:sqlite";
import { sqliteStatus, registerSqliteSchemaFunctions } from "@canopy/db/sqlite-bootstrap";
import { acquireSqliteLifecycle, trySqliteShutdownClaim } from "@canopy/db/sqlite-lifecycle";
import type { RelocationFence } from "./relocation-fence.ts";

export const sqliteRelocationIdleBeforeV4 = `NOT EXISTS (SELECT 1 FROM turns WHERE status='running')
  AND NOT EXISTS (SELECT 1 FROM bot_turns WHERE status='running')
  AND NOT EXISTS (SELECT 1 FROM thread_items WHERE type='background_task' AND status='in_progress')
  AND NOT EXISTS (SELECT 1 FROM worker_commands c JOIN turns t ON t.id=c.turn_id
    WHERE c.kind='startTurn' AND c.status IN ('delivered','completed') AND t.status='queued')`;

export const sqliteRelocationIdle =
  sqliteRelocationIdleBeforeV4 +
  ` AND NOT EXISTS (SELECT 1 FROM bot_history_resets WHERE lease_until>strftime('%Y-%m-%dT%H:%M:%f000Z','now'))`;

export function openRelocationDatabase(path: string, busyTimeout = 5000, allowPriorSchema = false) {
  const status = sqliteStatus(path);

  if (status !== "ready" && !(allowPriorSchema && status === "upgrade"))
    throw new Error("The gateway SQLite database is not ready.");
  const db = new Database(path, { readwrite: true, strict: true });

  try {
    registerSqliteSchemaFunctions(db);
    db.exec(`PRAGMA busy_timeout=${busyTimeout}; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON`);

    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

interface FenceRow {
  operation_id: string;
  state: RelocationFence["state"];
  idle: number;
}

export class SqliteRelocationGuard {
  private shutdown: Disposable | undefined;
  private constructor(
    private readonly path: string,
    private readonly db: Database,
    private readonly lifecycle: Disposable,
  ) {}

  static open(path: string) {
    const lifecycle = acquireSqliteLifecycle(path);

    try {
      return new SqliteRelocationGuard(path, openRelocationDatabase(path, 0), lifecycle);
    } catch (error) {
      lifecycle[Symbol.dispose]();
      throw error;
    }
  }

  readFence() {
    return this.db
      .query<FenceRow, []>(`SELECT operation_id,state,${sqliteRelocationIdle} AS idle FROM gateway_relocation_fence`)
      .all()
      .map((row) => ({ ...row, idle: row.idle === 1 }));
  }

  claimShutdown(id: string) {
    try {
      return this.db
        .transaction(() => {
          const idle = this.db
            .query(
              `SELECT 1 FROM gateway_relocation_fence WHERE operation_id=? AND state='draining' AND ${sqliteRelocationIdle}`,
            )
            .get(id);

          if (!idle) return false;
          this.shutdown ??= trySqliteShutdownClaim(this.path);

          return Boolean(this.shutdown);
        })
        .immediate();
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "SQLITE_BUSY") return false;
      throw error;
    }
  }

  close() {
    try {
      this.db.close();
    } finally {
      this.shutdown?.[Symbol.dispose]();
      this.lifecycle[Symbol.dispose]();
    }
  }
}
