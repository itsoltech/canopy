import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { checkCheckoutAvailable } from "./checkout-commands.ts";
import { rowLock } from "./storage-sql.ts";

export function lockThreadRow(threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`SELECT id FROM threads WHERE id=${threadId} ${rowLock(sql)}`;
  });
}

export function lockOwnerThread(threadId: string, owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`SELECT id FROM threads WHERE id=${threadId} AND owner_user_id=${owner} ${rowLock(sql)}`;
  });
}

export function checkThreadCheckout(worker: string, cwd: string) {
  return SqlClient.SqlClient.use((sql) => checkCheckoutAvailable(sql, worker, cwd));
}
