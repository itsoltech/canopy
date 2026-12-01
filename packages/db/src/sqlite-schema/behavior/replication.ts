import type { Database } from "bun:sqlite";
import ranges from "./replication-ranges.sql" with { type: "text" };
import pending from "./replication-pending.sql" with { type: "text" };
import { replicationBindings } from "./replication-bindings.ts";

export const replicationBehavior = [ranges, pending, replicationBindings].join("\n");

const deferred = new WeakSet<Database>();
const pendingRows = new WeakSet<Database>();

export function registerSqliteReplication(db: Database) {
  // A hint only: SQLite, including its savepoints, owns all pending rows. A rolled-back
  // statement may leave a spurious hint but can never publish a rolled-back event.
  db.function("canopy_defer_replication", () => {
    if (!deferred.has(db)) return 0;
    pendingRows.add(db);

    return 1;
  });
  db.function(
    "canopy_instance_alias",
    { deterministic: true },
    (global: string, local: string) => (global.split(":")[1] ?? "") !== local,
  );
}

/** sqliteLayer owns the outer commit. Raw maintenance clients normally execute single statements. */
export function setSqliteReplicationDeferred(db: Database, enabled: boolean) {
  if (enabled) deferred.add(db);
  else deferred.delete(db);
}

export function flushSqliteReplication(db: Database) {
  if (!pendingRows.has(db)) return;

  if (!db.inTransaction) throw new Error("Replication must flush inside the committing transaction");

  const next = db
    .query<{ id: bigint }, []>("SELECT id FROM canopy_replication_pending ORDER BY id LIMIT 1")
    .safeIntegers(true);

  const consume = db.query("DELETE FROM canopy_replication_pending WHERE id=?");

  for (let row = next.get(); row; row = next.get()) consume.run(row.id);
}

/** Manual COMMIT and root RELEASE may fail and leave the caller's transaction usable. */
export function commitSqliteReplication<A>(db: Database, commit: () => A): A {
  if (!pendingRows.has(db)) return commit();

  if (!db.inTransaction) throw new Error("Replication must commit inside the active transaction");

  const savepoint = "canopy_replication_" + crypto.randomUUID().replaceAll("-", "");
  db.run("SAVEPOINT " + savepoint);

  try {
    flushSqliteReplication(db);

    // A successful outer commit releases the private savepoint along with the caller's levels.
    return commit();
  } catch (cause) {
    if (db.inTransaction) {
      try {
        db.run("ROLLBACK TO " + savepoint);
        db.run("RELEASE " + savepoint);
      } catch (rollback) {
        db.close(true);
        throw new AggregateError([cause, rollback], "SQLite could not roll back deferred replication");
      }
    }

    throw cause;
  }
}

// A failed COMMIT can leave the transaction open. ROLLBACK TO may then restore a previously
// drained row. Only a completed outer transaction makes it safe to forget the hint.
export function finishSqliteReplicationTransaction(db: Database) {
  if (!db.inTransaction) pendingRows.delete(db);
}
