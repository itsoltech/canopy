import type { Database, SQLQueryBindings, Statement } from "bun:sqlite";
import { Context, Effect, Fiber, Option, Stream } from "effect";
import { SqlClient, type SqlConnection, type SqlError } from "effect/sql";
import { sqliteBindings } from "./bindings.ts";
import { retryBusy, sqliteCall } from "./execute.ts";
import { sqlitePlaceholders } from "./placeholders.ts";
import { isTransactionControl, statementTransaction } from "./statement-transaction.ts";

import type { SqliteTransactionLevels } from "./transaction-levels.ts";

type Prepared = Statement<SqlConnection.Row, SQLQueryBindings[]>;

type Transform = Parameters<SqlConnection.Connection["execute"]>[2];

function bindings(statement: Prepared, params: ReadonlyArray<unknown>): SQLQueryBindings[] {
  // Bun reuses the previous bindings of a cached statement when called without arguments.
  // A missing owner parameter must never reuse the previous request's owner.
  if (statement.paramsCount !== params.length) throw new RangeError("SQLite parameter count mismatch");

  return sqliteBindings(params);
}

type Cursor = ReturnType<Prepared["iterate"]>;

function nextBatch(cursor: Cursor, transform: Transform) {
  const batch: SqlConnection.Row[] = [];

  while (batch.length < 64) {
    const next = cursor.next();

    if (next.done) return [transform ? transform(batch) : batch, Option.none<Cursor>()] as const;
    batch.push(next.value);
  }

  return [transform ? transform(batch) : batch, Option.some(cursor)] as const;
}

export function sqliteConnection(
  db: Database,
  transaction: SqlClient.SqlClient["transactionService"],
  levels: SqliteTransactionLevels,
  assertLease?: () => void,
  writerStatement?: (sql: string) => void,
): SqlConnection.Connection {
  function assertTransactionActive() {
    assertLease?.();

    if (db.inTransaction) return;
    const fiber = Fiber.getCurrent();

    // SQLite can roll back the entire transaction on a statement error. A caller catching
    // that error must never publish a later write in autocommit mode.
    if (fiber && Context.getOrUndefined(fiber.context, transaction))
      throw new Error("SQLite rolled back the active transaction");
  }

  // Retrying inside a transaction belongs to its caller's rollback boundary.
  const standalone = <A>(attempt: Effect.Effect<A, SqlError.SqlError>) =>
    db.inTransaction ? attempt : retryBusy(attempt);

  const query = <A>(
    sql: string,
    params: ReadonlyArray<unknown>,
    cached: boolean,
    run: (statement: Prepared, args: SQLQueryBindings[]) => A,
  ) =>
    levels.gated(
      Effect.flatMap(SqlClient.SafeIntegers, (safe) => {
        const attempt = sqliteCall("execute", () => {
          assertTransactionActive();

          writerStatement?.(sql);
          const nativeSql = sqlitePlaceholders(sql);

          const statement = cached
            ? db.query<SqlConnection.Row, SQLQueryBindings[]>(nativeSql)
            : db.prepare<SqlConnection.Row, SQLQueryBindings[]>(nativeSql);

          try {
            const args = bindings(statement, params);
            statement.safeIntegers(safe);

            return statementTransaction(db, nativeSql, statement.readonly, () => run(statement, args));
          } finally {
            if (!cached) statement.finalize();
          }
        });

        return standalone(attempt);
      }),
      sql,
    );

  const rows = (sql: string, params: ReadonlyArray<unknown>, transform: Transform, cached: boolean) =>
    query(sql, params, cached, (statement, args) => {
      const result = statement.all(...args);

      return transform ? transform(result) : result;
    });

  const values = (sql: string, params: ReadonlyArray<unknown>, cached: boolean) =>
    query(sql, params, cached, (statement, args) => statement.values(...args) ?? []);

  return {
    execute: (sql, params, transform) => rows(sql, params, transform, true),
    executeRaw: (sql, params) => rows(sql, params, undefined, true),
    executeUnprepared: (sql, params, transform) => rows(sql, params, transform, false),
    executeValues: (sql, params) => values(sql, params, true),
    executeValuesUnprepared: (sql, params) => values(sql, params, false),
    executeStream: (sql, params, transform) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const safe = yield* SqlClient.SafeIntegers;

          const statement = yield* Effect.acquireRelease(
            levels.gated(
              standalone(
                sqliteCall("prepare", () => {
                  assertTransactionActive();

                  writerStatement?.(sql);

                  return db.prepare<SqlConnection.Row, SQLQueryBindings[]>(sqlitePlaceholders(sql));
                }),
              ),
              sql,
            ),
            (stmt) => Effect.sync(() => stmt.finalize()),
          );

          if (!statement.readonly || isTransactionControl(sql)) {
            const result = yield* rows(sql, params, transform, false);

            return Stream.fromArray(result);
          }

          return Stream.paginate(undefined, (cursor: Cursor | undefined) => {
            const read = sqliteCall("iterate", () => {
              assertTransactionActive();

              return nextBatch(
                cursor ?? statement.safeIntegers(safe).iterate(...bindings(statement, params)),
                transform,
              );
            });

            // A busy first step can start a fresh cursor. Never replay a batch after rows
            // have escaped to the consumer, or change its pinned WAL snapshot mid-stream.
            return levels.gated(cursor ? read : standalone(read), sql);
          });
        }),
      ),
  };
}
