import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";

/** Check a historical fork point in its source's sequence domain, including later restores. */
export function turnVisible(sql: SqlClient.SqlClient, turn: Statement.Fragment, cutoff: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`(${cutoff} IS NULL OR NOT EXISTS (
    SELECT 1 FROM thread_rewind_turns m JOIN thread_rewinds r ON r.id=m.rewind_id
    WHERE m.turn_id=${turn} AND r.completed_seq<=${cutoff} AND (r.restored_seq IS NULL OR r.restored_seq>${cutoff})))`
    : sql`thread_turn_visible_at(${turn},${cutoff})`;
}
