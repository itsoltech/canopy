import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

export function saveRangeContent(
  sql: SqlClient.SqlClient,
  thread: string,
  content: { sha256: string; data: Uint8Array },
) {
  if (isSqlite(sql)) return saveSqliteContent(sql, thread, content.sha256, sql`SELECT ${content.data} AS data`);

  return sql`INSERT INTO thread_replication_content(thread_id,sha256,data)
    VALUES(${thread},${content.sha256},${content.data}) ON CONFLICT DO NOTHING`;
}

/** The writer transaction keeps a missing hash reserved while we encode the original bytes. */
export function saveSqliteContent(sql: SqlClient.SqlClient, thread: string, hash: string, source: Statement.Fragment) {
  return sql`WITH packed AS MATERIALIZED (
    SELECT data,canopy_pack(data) AS encoded FROM (${source})
    WHERE NOT EXISTS (SELECT 1 FROM thread_replication_content WHERE thread_id=${thread} AND sha256=${hash})
  ) INSERT INTO thread_replication_content(thread_id,sha256,data,original_bytes)
    SELECT ${thread},${hash},coalesce(encoded,data),CASE WHEN encoded IS NOT NULL THEN length(data) END FROM packed`;
}
