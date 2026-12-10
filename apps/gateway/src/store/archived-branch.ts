import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";
import type { WorktreeRow } from "./worktrees.ts";

/** Briefly exclude admissions while publishing the durable fence. A busy worker can be retried on the next sweep. */
export const lockBranchAdmission = (sql: SqlClient.SqlClient, worker: string) =>
  isSqlite(sql)
    ? Effect.succeed(true)
    : sql<{
        locked: boolean;
      }>`SELECT pg_try_advisory_xact_lock(branch_cleanup_admission_key(${worker})) AS locked`.pipe(
        Effect.map((rows) => rows[0]!.locked),
      );

/** SQLite needs the exact live-command predicate to use its partial worker_id index. */
export const deliveredCheckoutCommand = (sql: SqlClient.SqlClient) =>
  sql`c.status IN ('pending','delivered') AND c.status='delivered'`;

/** Verify under the reservation lock or the committed admission fence in require_available_thread_branch. */
export function lockArchivedBranchUsers(sql: SqlClient.SqlClient, tree: WorktreeRow) {
  return sql<{ eligible: boolean }>`SELECT
      NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.worker_id=w.worker_id AND c.kind='switchThreadBranch'
        AND ${deliveredCheckoutCommand(sql)} AND ${isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM json_each(c.result,'$.destinations') WHERE value=w.branch)` : sql`(c.result->'destinations') ? w.branch`})
      AND EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id=w.id AND t.archived_at IS NOT NULL AND t.deleted_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM threads t WHERE t.worker_id=w.worker_id AND t.archived_at IS NULL
        AND t.deleted_at IS NULL AND ${isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM worktree_branch_usage u WHERE u.worktree_id=w.id AND u.thread_id=t.id)` : sql`worktree_branch_used_by(w,t)`}) AS eligible
    FROM worktrees w WHERE w.id=${tree.id} AND w.owner_user_id=${tree.owner_user_id}
      AND w.worker_id=${tree.worker_id} AND NOT w.external AND w.detached_commit='' AND w.branch=${tree.branch}`.pipe(
    Effect.map((rows) => Boolean(rows[0]?.eligible)),
  );
}
