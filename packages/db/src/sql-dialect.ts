import type { SqlClient } from "effect/sql";

export const isSqlite = (_sql?: SqlClient.SqlClient): boolean => true;

export const databaseNow = (sql: SqlClient.SqlClient) => sql`strftime('%Y-%m-%dT%H:%M:%f000Z','now')`;
