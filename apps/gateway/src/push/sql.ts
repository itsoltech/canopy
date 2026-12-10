import type { SqlClient, Statement } from "effect/sql";
import { databaseNow, isSqlite, secondsFromNow } from "../store/storage-sql.ts";

export { daysFromNow } from "../store/storage-sql.ts";

/** Enrollment expiry is checked against wall time even inside a transaction. */
export function pushWallTime(sql: SqlClient.SqlClient, seconds = 0) {
  if (isSqlite(sql)) return seconds ? secondsFromNow(sql, seconds) : databaseNow(sql);

  return seconds ? sql`clock_timestamp() + make_interval(secs => ${seconds})` : sql`clock_timestamp()`;
}

export function dismissalThrottleEnd(sql: SqlClient.SqlClient, seconds: number) {
  return isSqlite(sql)
    ? sql`canopy_timestamp_add(s.last_dismissal_at, ${seconds * 1000})`
    : sql`s.last_dismissal_at + make_interval(secs => ${seconds})`;
}

export function mutedThread(sql: SqlClient.SqlClient, threadId: Statement.Fragment, owner: Statement.Fragment) {
  if (!isSqlite(sql)) return sql`mobile_push_thread_muted(${threadId}, ${owner})`;

  return sql`EXISTS (SELECT 1 FROM mobile_push_muted_threads WHERE thread_id = ${threadId} AND owner_user_id = ${owner})`;
}
