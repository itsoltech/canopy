import type { SqlClient } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

/** Each fork's cutoff belongs to the sequence domain of its immediate source. */
export function forkChain(sql: SqlClient.SqlClient, thread: string) {
  if (!isSqlite(sql)) return sql`SELECT * FROM thread_fork_chain(${thread}::uuid)`;

  return sql`WITH RECURSIVE chain(thread_id,upto_seq,level) AS (
    SELECT ${thread.toLowerCase()},NULL,0
    UNION ALL SELECT t.fork_source_thread_id,ft.last_seq,chain.level+1
      FROM chain JOIN threads t ON t.id=chain.thread_id JOIN turns ft ON ft.id=t.fork_after_turn_id
  ) SELECT * FROM chain`;
}

/** Called inside the source transaction, with the clock already reserved. */
export function seedRange(sql: SqlClient.SqlClient, thread: string) {
  return isSqlite(sql)
    ? sql`INSERT INTO canopy_replication_seed(thread_id) VALUES(${thread.toLowerCase()})`
    : sql`SELECT thread_replication_seed(${thread}::uuid)`;
}

export function enqueueLegacy(sql: SqlClient.SqlClient, thread: string, kind: string, id: string) {
  return isSqlite(sql)
    ? sql`INSERT INTO canopy_replication_enqueue(thread_id,kind,entity_id) VALUES(${thread.toLowerCase()},${kind},${id})`
    : sql`SELECT thread_replication_enqueue(${thread}::uuid,${kind},${id})`;
}
