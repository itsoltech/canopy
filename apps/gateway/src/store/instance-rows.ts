import type { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import type { InstanceRow, AssignmentRow } from "./instance-config.ts";
import { isSqlite } from "./storage-sql.ts";

export function instanceRows(sql: SqlClient.SqlClient) {
  return <R extends InstanceRow>(rows: readonly R[]): readonly R[] =>
    isSqlite(sql)
      ? jsonRows(
          sql,
          "api_key",
          "env",
          "runtime",
          "favorites",
          "hidden_models",
          "shown_models",
          "custom_models",
          "proxy_codex",
        )(rows).map((row) => ({ ...row, all_workers: Boolean(row.all_workers), built_in: Boolean(row.built_in) }))
      : rows;
}

export function assignmentRows(sql: SqlClient.SqlClient) {
  return (rows: readonly AssignmentRow[]): readonly AssignmentRow[] =>
    isSqlite(sql)
      ? jsonRows(
          sql,
          "proxy_codex",
          "overrides",
        )(rows).map((row) => ({ ...row, enabled: row.enabled === null ? null : Boolean(row.enabled) }))
      : rows;
}
