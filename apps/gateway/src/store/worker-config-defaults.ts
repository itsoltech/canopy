import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { databaseNow, isSqlite } from "./storage-sql.ts";

export function refreshInheritedCliIntervals(userId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{ worker_id: string }>`UPDATE worker_configs AS c SET version = c.version + 1,
        updated_by = ${userId}, updated_at = ${databaseNow(sql)} FROM workers w
        WHERE w.id = c.worker_id AND w.owner_user_id = ${userId}
          AND ${isSqlite(sql) ? sql`json_type(c.config,'$.cliUpdateCheckMinutes') IS NULL` : sql`NOT (c.config ? 'cliUpdateCheckMinutes')`} RETURNING worker_id`;
  });
}
