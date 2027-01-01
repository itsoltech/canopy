import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { isSqlite } from "./storage-sql.ts";
import type { ThreadRow } from "./rows.ts";

/** SQLite has no result type metadata, including for fields which can be null. */
export function threadRows(sql: SqlClient.SqlClient) {
  return <T extends ThreadRow>(query: Effect.Effect<readonly T[], SqlError.SqlError>) =>
    !isSqlite(sql)
      ? query
      : query.pipe(
          Effect.map((records) =>
            jsonRows(
              sql,
              "settings",
              "context_usage",
              "newest_pull_request",
              "last_user_turn_choices",
              "pending_provider_selection",
              "task_list",
              "unseen_turn",
              "notice_interaction",
              "worktree",
              "checkout_head",
              "imported",
            )(records).map((row) => {
              const result = {
                ...row,
                last_seq: BigInt(row.last_seq),
                title_revision: BigInt(row.title_revision),
                created_at: new Date(row.created_at),
              };

              if (row.pull_request_revision != null) result.pull_request_revision = BigInt(row.pull_request_revision);

              for (const key of [
                "last_reply_at",
                "archived_at",
                "deleted_at",
                "snoozed_until",
                "last_activity_at",
              ] as const) {
                const value = row[key];

                if (value) result[key] = new Date(value);
              }

              for (const key of [
                "auto_archive_on_merge",
                "permission_mode_selected",
                "can_switch_provider",
                "project_secrets_configured",
                "started_by_bot",
                "started_automatically",
                "detached_from_source",
                "remote_parent_detached",
                "title_requested",
                "snoozed",
                "marked_unread",
                "has_pending_requests",
                "notice_waiting_input",
                "turn_starting",
              ] as const) {
                if (row[key] != null) result[key] = Boolean(row[key]);
              }

              return result;
            }),
          ),
        );
}
