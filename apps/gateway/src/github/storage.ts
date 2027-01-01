import { Effect, Predicate } from "effect";
import { SqlClient, type SqlError, type Statement } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

const json = new Set([
  "permissions",
  "context",
  "cursors",
  "created_pr",
  "existing_pr",
  "parameters",
  "payload",
  "last_known",
  "summary",
  "agent_repositories",
  "tools",
  "legacy_headers",
  "error",
]);

const flags = new Set([
  "suspended",
  "private",
  "enabled",
  "selected",
  "github_allow_writes",
  "current_branch",
  "has_current_branch",
  "expired",
  "refresh",
  "no_project",
  "all_projects",
  "all_bots",
  "branch_discovery",
]);

const ints = new Set([
  "interval_seconds",
  "slot",
  "number",
  "used",
  "remaining",
  "limit_count",
  "failures",
  "installation_count",
  "repository_count",
  "installations",
  "repositories",
  "total",
]);

const dates = new Set([
  "catalog_verified_at",
  "refresh_lease_until",
  "expires_at",
  "verified_at",
  "next_poll_at",
  "lease_until",
  "reset_at",
  "retry_at",
  "active_until",
  "occurred_at",
  "watched_until",
  "created_at",
  "archived_at",
  "unlinked_at",
  "refreshed_at",
]);

/** GitHub projections return 64-bit revisions, sequences and context IDs exactly. Only bounded counters are numbers. */
export function githubRows(sql: SqlClient.SqlClient) {
  return <R extends object>(statement: Effect.Effect<readonly R[], SqlError.SqlError>) =>
    isSqlite(sql)
      ? statement.pipe(
          Effect.provideService(SqlClient.SafeIntegers, true),
          Effect.map((rows) =>
            rows.map((row) => {
              const result = { ...row };

              for (const column of Object.keys(row)) {
                if (!Predicate.hasProperty(row, column) || row[column] == null) continue;
                const value = row[column];

                if (json.has(column) && Predicate.isString(value))
                  Object.assign(result, { [column]: JSON.parse(value) });
                else if (flags.has(column)) Object.assign(result, { [column]: Boolean(value) });
                else if (ints.has(column)) Object.assign(result, { [column]: Number(value) });
                else if (dates.has(column) && Predicate.isString(value))
                  Object.assign(result, { [column]: new Date(value) });
              }

              return result;
            }),
          ),
        )
      : statement;
}

export function sameJson(sql: SqlClient.SqlClient, a: Statement.Fragment, b: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`((${a} IS NULL)=(${b} IS NULL) AND canopy_json_equal(${a},${b}))`
    : sql`(${a} IS NOT DISTINCT FROM ${b})`;
}
