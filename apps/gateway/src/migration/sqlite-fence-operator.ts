import { sqliteStatus } from "@canopy/db/sqlite-bootstrap";
import { acquireSqliteLifecycle, trySqliteLifecycle, trySqliteShutdownClaim } from "@canopy/db/sqlite-lifecycle";
import { openRelocationDatabase, sqliteRelocationIdle, sqliteRelocationIdleBeforeV4 } from "./sqlite-relocation.ts";
import type { RelocationFence } from "./relocation-fence.ts";
import { DatabaseMigrationError } from "@canopy/db/migration-source";

export function requestSqliteDrain(path: string, operationId: string) {
  using db = openRelocationDatabase(path);

  const updated = db
    .query(`INSERT INTO gateway_relocation_fence(operation_id,state)
    SELECT ?,'draining' WHERE NOT EXISTS (SELECT 1 FROM gateway_relocation_receipts WHERE run_id=?)
    ON CONFLICT(singleton) DO UPDATE SET operation_id=excluded.operation_id
      WHERE operation_id=excluded.operation_id RETURNING operation_id`)
    .get(operationId, operationId);

  if (!updated) throw new DatabaseMigrationError("A different operation already fenced this gateway.");
}

export function readSqliteFence(path: string): RelocationFence | undefined {
  using offline = trySqliteLifecycle(path);

  if (sqliteStatus(path) === "bootstrap") return undefined;
  using db = openRelocationDatabase(path, 5000, true);

  const idle =
    offline && db.query("SELECT 1 FROM pragma_user_version WHERE user_version<4").get()
      ? sqliteRelocationIdleBeforeV4
      : sqliteRelocationIdle;

  return db
    .transaction(() => {
      if (offline) db.run(`UPDATE gateway_relocation_fence SET state='drained' WHERE state='draining' AND ${idle}`);

      return (
        db.query<RelocationFence, []>("SELECT operation_id AS operationId,state FROM gateway_relocation_fence").get() ??
        undefined
      );
    })
    .deferred();
}

export function commitSqliteFence(path: string, operationId: string) {
  using _offline = acquireSqliteLifecycle(path);
  using db = openRelocationDatabase(path);

  const updated = db
    .query(`UPDATE gateway_relocation_fence SET state='committed'
    WHERE operation_id=? AND state IN ('drained','committed') AND ${sqliteRelocationIdle}
    AND NOT EXISTS (SELECT 1 FROM gateway_relocation_receipts WHERE run_id=?) RETURNING operation_id`)
    .get(operationId, operationId);

  if (!updated) throw new DatabaseMigrationError("Only the matching offline and drained source can be committed.");
}

export function clearSqliteFence(path: string, operationId: string, imported: boolean) {
  using db = openRelocationDatabase(path);

  return db
    .transaction(() => {
      const restored = Boolean(db.query("SELECT 1 FROM gateway_relocation_receipts WHERE run_id=?").get(operationId));

      if (restored !== imported)
        throw new DatabaseMigrationError("The gateway relocation fence does not match this database.");
      const states = imported ? "state='drained'" : "state IN ('draining','drained')";
      db.query(`DELETE FROM gateway_relocation_fence WHERE operation_id=? AND ${states}`).run(operationId);

      if (db.query("SELECT 1 FROM gateway_relocation_fence").get())
        throw new DatabaseMigrationError("The gateway relocation fence cannot be cleared in its current state.");

      using claim = trySqliteShutdownClaim(path);

      return { shuttingDown: !claim };
    })
    .immediate();
}
