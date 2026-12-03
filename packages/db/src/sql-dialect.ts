import type { SqlClient } from "effect/sql";

export const isSqlite = (sql: SqlClient.SqlClient) => sql.onDialectOrElse({ sqlite: () => true, orElse: () => false });

export const databaseNow = (sql: SqlClient.SqlClient) =>
  isSqlite(sql) ? sql`strftime('%Y-%m-%dT%H:%M:%f000Z','now')` : sql`now()`;
