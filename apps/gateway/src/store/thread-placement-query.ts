import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";

export function turnLocalProfile(sql: SqlClient.SqlClient, turn: Statement.Fragment, worker: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`(SELECT profile_id FROM thread_turn_local_profiles WHERE turn_id=${turn}.id AND worker_id=${worker})`
    : sql`thread_turn_local_profile(${turn},${worker})`;
}

/** Preserve the int64 counters of a locked thread through bun:sqlite's ordinary number mode. */
export function placementThreadColumns(sql: SqlClient.SqlClient) {
  return isSqlite(sql)
    ? sql`s.*,CAST(s.last_seq AS TEXT) AS last_seq,CAST(s.pull_request_revision AS TEXT) AS pull_request_revision,
    CAST(s.title_revision AS TEXT) AS title_revision`
    : sql`s.*`;
}
