import type { Database } from "bun:sqlite";
import { Effect, Semaphore } from "effect";
import { SqlClient, type SqlConnection } from "effect/sql";
import { sqliteConnection } from "./connection.ts";
import { finishTransaction } from "./statement-transaction.ts";
import { sqliteCall } from "./execute.ts";

import { sqliteLeaseOwner } from "./lease-owner.ts";
import type { SqliteTransactionLevels } from "./transaction-levels.ts";

export function sqliteLeases(
  db: Database,
  transaction: SqlClient.SqlClient["transactionService"],
  levels: SqliteTransactionLevels,
  reentrancyTimeoutMs: number,
  writerStatement?: (sql: string) => void,
) {
  const owner = sqliteLeaseOwner(reentrancyTimeoutMs);
  const connection = sqliteConnection(db, transaction, levels, undefined, writerStatement);

  const access = SqlClient.makeSqliteAcquirers({
    connection: Effect.succeed(connection),
    semaphore: Semaphore.makeUnsafe(1),
    isTransaction: () => db.inTransaction,
  });

  const release = Effect.sync(() => {
    try {
      if (db.inTransaction) db.run("ROLLBACK");
      finishTransaction(db);
    } catch (cause) {
      db.close(true);
      throw cause;
    }
  });

  // A scoped reservation may contain an unfinished manual BEGIN. Roll back before its permit is returned.
  const acquirer = Effect.andThen(
    owner.checked(access.acquirer),
    Effect.gen(function* () {
      let active = true;
      yield* Effect.addFinalizer(() => {
        active = false;

        return release;
      });

      return sqliteConnection(
        db,
        transaction,
        levels,
        () => {
          if (!active) throw new Error("SQLite reservation has ended");
        },
        writerStatement,
      );
    }),
  );

  const borrower: SqlConnection.Borrower = (work) =>
    owner.checked(
      access.borrower((conn) =>
        owner.owned(
          work(conn).pipe(
            Effect.tap(() =>
              sqliteCall("execute", () => {
                if (db.inTransaction) throw new Error("Manual SQLite transactions require a scoped sql.reserve");
              }),
            ),
            Effect.ensuring(release),
          ),
        ),
      ),
    );

  return { ...access, acquirer, borrower, owner };
}
