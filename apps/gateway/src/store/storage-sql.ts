import type { SqlClient, Statement } from "effect/sql";

export const isSqlite = (sql: SqlClient.SqlClient) => sql.onDialectOrElse({ sqlite: () => true, orElse: () => false });

/** SQLite's BEGIN IMMEDIATE reserves the writer before these transaction reads. */
export function rowLock(sql: SqlClient.SqlClient, clause: Statement.Fragment = sql`FOR UPDATE`) {
  return isSqlite(sql) ? sql`` : clause;
}

export const databaseNow = (sql: SqlClient.SqlClient) =>
  isSqlite(sql) ? sql`strftime('%Y-%m-%dT%H:%M:%f000Z','now')` : sql`now()`;

export const secondsFromNow = (sql: SqlClient.SqlClient, seconds: number) =>
  isSqlite(sql)
    ? sql`strftime('%Y-%m-%dT%H:%M:%f000Z','now', ${seconds} || ' seconds')`
    : sql`now() + make_interval(secs => ${seconds})`;

export function daysFromNow(sql: SqlClient.SqlClient, days: number) {
  return isSqlite(sql) ? secondsFromNow(sql, days * 86_400) : sql`now() + make_interval(days => ${days})`;
}

/** One bound parameter even for a large journal batch or queue. */
export const uuidSet = (sql: SqlClient.SqlClient, ids: readonly string[]) =>
  isSqlite(sql)
    ? sql`SELECT value FROM json_each(${JSON.stringify(ids.map((id) => id.toLowerCase()))})`
    : sql`SELECT unnest(${ids}::uuid[])`;

export const textSet = (sql: SqlClient.SqlClient, values: readonly string[]) =>
  isSqlite(sql) ? sql`SELECT value FROM json_each(${JSON.stringify(values)})` : sql`SELECT unnest(${values}::text[])`;
