import type { Database } from "bun:sqlite";
import {
  commitSqliteReplication,
  finishSqliteReplicationTransaction,
  flushSqliteReplication,
} from "../sqlite-schema/behavior/replication.ts";
import { forgetManualSavepoints, manualSavepoint } from "./manual-savepoints.ts";

const keyword = /^(?:[\s;]|--[^\n]*|\/\*[\s\S]*?\*\/)*([a-z]+)/i;
const mutations = new Set(["INSERT", "UPDATE", "DELETE", "REPLACE", "WITH"]);
const controls = new Set(["BEGIN", "SAVEPOINT", "ROLLBACK", "RELEASE", "COMMIT", "END"]);

export function sqliteCommand(sql: string) {
  return keyword.exec(sql)?.[1]?.toUpperCase() ?? "";
}

export function isTransactionControl(sql: string) {
  return controls.has(sqliteCommand(sql));
}

export function finishTransaction(db: Database) {
  forgetManualSavepoints(db);
  finishSqliteReplicationTransaction(db);
}

/** Hold back RETURNING rows until their deferred replication changes are durable. */
export function statementTransaction<A>(db: Database, sql: string, readonly: boolean, run: () => A): A {
  const first = keyword.exec(sql);
  const command = first?.[1]?.toUpperCase() ?? "";

  if (controls.has(command)) {
    // A native OR ROLLBACK can end a raw reservation’s previous root before its next BEGIN.
    if (!db.inTransaction) finishTransaction(db);
    const commit = () => commitSqliteReplication(db, run);

    const result =
      db.inTransaction && (command === "COMMIT" || command === "END")
        ? commit()
        : manualSavepoint(db, command, sql.slice(first?.[0].length), commit, run);

    if (!db.inTransaction) finishTransaction(db);

    return result;
  }

  if (db.inTransaction || readonly || !mutations.has(command)) return run();
  db.run("BEGIN IMMEDIATE");

  try {
    const result = run();
    flushSqliteReplication(db);
    db.run("COMMIT");
    finishTransaction(db);

    return result;
  } catch (cause) {
    if (db.inTransaction) {
      try {
        db.run("ROLLBACK");
      } catch (rollback) {
        // A shared connection with an unknown open write must never return to another owner.
        db.close(true);
        throw new AggregateError([cause, rollback], "SQLite could not roll back the standalone write");
      }
    }

    finishTransaction(db);
    throw cause;
  }
}
