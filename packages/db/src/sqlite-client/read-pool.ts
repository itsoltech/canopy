import { Database } from "bun:sqlite";
import { Effect, Semaphore } from "effect";
import type { SqlClient, SqlConnection } from "effect/sql";
import { registerSqliteSchemaFunctions } from "../sqlite-schema/functions.ts";
import { sqliteConnection } from "./connection.ts";
import { sqliteLeaseOwner } from "./lease-owner.ts";
import { retryBusy, sqliteCall } from "./execute.ts";
import type { SqliteTransactionLevels } from "./transaction-levels.ts";
import type { SqliteAccess } from "./read-routing.ts";

export function sqliteReadConnections(path: string, requested = 4) {
  if (!Number.isSafeInteger(requested) || requested < 0) throw new RangeError("Invalid SQLite read connection count");

  return path === ":memory:" ? 0 : requested;
}

export function sqliteReaders(
  path: string,
  count: number,
  timeout: number,
  transaction: SqlClient.SqlClient["transactionService"],
  levels: SqliteTransactionLevels,
  currentSetting: (name: string) => string | null,
) {
  return Effect.gen(function* () {
    const idle: SqlConnection.Connection[] = [];

    for (let i = 0; i < count; i++) {
      const db = yield* Effect.acquireRelease(
        sqliteCall("connect", () => new Database(path, { readonly: true, strict: true })),
        (reader) => Effect.sync(() => reader.close(true)),
      );

      yield* retryBusy(
        sqliteCall("configure", () => {
          db.run("PRAGMA busy_timeout = 0");
          db.run("PRAGMA query_only = ON");
          registerSqliteSchemaFunctions(db, currentSetting);
        }),
      );
      idle.push(sqliteConnection(db, transaction, levels));
    }

    const permits = Semaphore.makeUnsafe(count);
    // SAFETY: Each checkout holds a permit before popping, and returns its reader before releasing the permit.
    const take = Effect.sync(() => idle.pop()!);

    const release = (conn: SqlConnection.Connection) =>
      Effect.sync(() => {
        idle.push(conn);
      });

    const owner = sqliteLeaseOwner(timeout);

    const checkout = Effect.uninterruptibleMask((restore) =>
      Effect.andThen(restore(owner.checked(permits.takeScoped(1))), Effect.acquireRelease(take, release)),
    );

    return {
      acquirer: Effect.tap(checkout, () => owner.reserve),
      borrower: (work) =>
        owner.active()
          ? Effect.scoped(Effect.flatMap(checkout, work))
          : permits.withPermit(Effect.acquireUseRelease(take, work, release)),
    } satisfies SqliteAccess;
  });
}
