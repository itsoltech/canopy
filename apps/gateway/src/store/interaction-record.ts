import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import type { InteractionRow } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";

export function interactionRows(sql: SqlClient.SqlClient) {
  return <T extends InteractionRow>(rows: Effect.Effect<readonly T[], SqlError.SqlError>) =>
    isSqlite(sql)
      ? rows.pipe(
          Effect.map((records) =>
            records.map((row) => ({
              ...row,
              request: JSON.parse(String(row.request)),
              response: row.response == null ? null : JSON.parse(String(row.response)),
              created_at: new Date(row.created_at),
              ...(row.expires_at && { expires_at: new Date(row.expires_at) }),
              ...(row.question_wait != null && { question_wait: Boolean(row.question_wait) }),
            })),
          ),
        )
      : rows;
}
