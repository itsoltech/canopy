import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";
import type { WorktreeRow } from "./worktrees.ts";

export function worktreeRows(sql: SqlClient.SqlClient) {
  return <T extends WorktreeRow>(query: Effect.Effect<readonly T[], SqlError.SqlError>) =>
    isSqlite(sql)
      ? query.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              ...row,
              external: Boolean(row.external),
              created_at: new Date(row.created_at),
              last_used_at: new Date(row.last_used_at),
              removed_at: row.removed_at ? new Date(row.removed_at) : null,
            })),
          ),
        )
      : query;
}
