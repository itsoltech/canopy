import { checkCheckoutAvailable } from "./checkout-commands.ts";
import { worktreeRows } from "./worktree-record.ts";
import { databaseNow, rowLock, isSqlite, secondsFromNow } from "./storage-sql.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "./module-access.ts";
import { create, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { Invalid, NotFound, one } from "./errors.ts";
import { lockArchivedBranchUsers, lockBranchAdmission } from "./archived-branch.ts";
import type { WorktreeRow } from "./worktrees.ts";

export interface WorktreeLifecycleRow extends WorktreeRow {
  last_activity_at: Date;
  all_deleted: boolean;
  all_archived: boolean;
  archive_grace_period: boolean;
  research_managed: boolean;
  busy: boolean;
  removal_token: string | null;
  removal_command: Uint8Array | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shared by preview and the locked reservation. Includes every thread sharing the worktree. */
const snapshot = (sql: SqlClient.SqlClient) => sql`SELECT w.*,
  ${
    isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM autoresearch_worktrees a WHERE a.worktree_id=w.id)` : sql`false`
  } AS research_managed,
  (SELECT max(activity.at) FROM (
    SELECT w.last_used_at AS at
    UNION ALL SELECT max(t.created_at) FROM threads t WHERE t.worktree_id=w.id
    UNION ALL SELECT max(CASE WHEN u.completed_at>=coalesce(u.started_at,u.queued_at) AND u.completed_at>=u.queued_at THEN u.completed_at
      WHEN u.started_at>=u.queued_at THEN u.started_at ELSE u.queued_at END)
      FROM turns u JOIN threads t ON t.id=u.thread_id WHERE t.worktree_id=w.id
  ) activity) AS last_activity_at,
  EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id = w.id) AND
    NOT EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id = w.id AND t.deleted_at IS NULL) AS all_deleted,
  EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id = w.id AND t.deleted_at IS NULL) AND NOT EXISTS (
    SELECT 1 FROM threads t WHERE t.worktree_id = w.id AND t.deleted_at IS NULL AND t.archived_at IS NULL) AS all_archived,
  EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id = w.id AND t.deleted_at IS NULL
    AND t.archived_at > ${secondsFromNow(sql, -86400)}) AS archive_grace_period,
  (${
    isSqlite(sql)
      ? sql`EXISTS(SELECT 1 FROM turns u JOIN threads t ON t.id=u.thread_id
    WHERE t.worker_id=w.worker_id AND u.worktree_switch_source_cwd=w.path AND (
      u.status='running' OR EXISTS(SELECT 1 FROM thread_items i WHERE i.thread_id=t.id AND i.turn_id=u.id AND i.type='background_task' AND i.status='in_progress')))`
      : sql`worktree_has_switched_turn(w)`
  } OR EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id = w.id AND (
    t.status = 'creating' AND t.deleted_at IS NULL OR
    EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status IN ('queued', 'running')) OR
    EXISTS (SELECT 1 FROM interaction_requests i WHERE i.thread_id = t.id AND i.status = 'pending') OR
    EXISTS (SELECT 1 FROM thread_items i WHERE i.thread_id = t.id AND i.type = 'background_task' AND i.status = 'in_progress') OR
    EXISTS (SELECT 1 FROM goals g WHERE g.thread_id = t.id AND g.status NOT IN ('achieved', 'cancelled')
      AND (t.archived_at IS NULL AND t.deleted_at IS NULL OR g.status IN ('active', 'proposed'))) OR
    EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = t.id AND c.status IN ('pending', 'delivered')
      AND c.kind IN ('startTurn', 'createThread', 'setGoal') AND c.expires_at > ${databaseNow(sql)}))) OR
    -- A thread move's new worktree, before its thread owns it (docs/thread-transfers.md).
    EXISTS (SELECT 1 FROM computer_move_files f WHERE f.worktree_id = w.id
      AND f.state IN ('receiving', 'applied', 'staged', 'kept')) OR
    EXISTS (SELECT 1 FROM thread_transfers x WHERE x.state IN ('preparing', 'prepared')
      AND (x.target_worktree_id = w.id OR ${isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM json_each(x.worktree_attempts) a WHERE a.value->>'id'=w.id)` : sql`x.worktree_attempts @> jsonb_build_array(jsonb_build_object('id', w.id::text))`}))) AS busy
  FROM worktrees w`;

const lifecycleRows =
  (sql: SqlClient.SqlClient) => (query: Effect.Effect<readonly WorktreeLifecycleRow[], SqlError.SqlError>) =>
    query.pipe(
      worktreeRows(sql),
      Effect.map((rows) =>
        rows.map((row) => ({
          ...row,
          last_activity_at: new Date(row.last_activity_at),
          all_archived: Boolean(row.all_archived),
          all_deleted: Boolean(row.all_deleted),
          busy: Boolean(row.busy),
          research_managed: Boolean(row.research_managed),
          archive_grace_period: Boolean(row.archive_grace_period),
        })),
      ),
    );

export function worktreeLifecycleStore(sql: SqlClient.SqlClient) {
  return {
    worktreeInventory: (owner: string, project = "", worker = "", id = "") =>
      Effect.gen(function* () {
        if ([project, worker, id].some((value) => value && !UUID.test(value)))
          return yield* Effect.fail(new NotFound("worktree not found"));

        const rows = yield* sql<WorktreeLifecycleRow>`${snapshot(sql)}
          WHERE w.owner_user_id=${owner} ${!id ? sql`AND w.removed_at IS NULL` : sql`AND w.id=${id}`}
            ${project ? sql`AND w.project_id=${project}` : sql``}
            ${worker ? sql`AND w.worker_id=${worker}` : sql``}
          ORDER BY w.last_used_at DESC`.pipe(lifecycleRows(sql));

        if (id && !rows.length) return yield* Effect.fail(new NotFound("worktree not found"));

        return rows;
      }),

    reserveWorktreeRemoval: (
      owner: string,
      row: WorktreeLifecycleRow,
      command: MessageInitShape<typeof CommandSchema>,
      policyMatches?: (state: WorktreeLifecycleRow) => boolean,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!(yield* lockedOwnerModule(sql, owner, "threads")))
            return yield* Effect.fail(new Invalid(moduleDisabledMessage("threads")));
          const id = row.id;
          const message = create(CommandSchema, command);

          if (message.kind.case !== "removeWorktree") return yield* Effect.fail(new Invalid("Invalid removal command"));
          const removal = message.kind.value;

          // Queue/lifecycle writers take thread locks first, then the availability trigger locks the worktree.
          yield* sql`SELECT id FROM threads WHERE worktree_id = ${id} ORDER BY id ${rowLock(sql, sql`FOR UPDATE`)}`;

          const tree = yield* one(
            yield* sql<WorktreeLifecycleRow>`SELECT * FROM worktrees
          WHERE id = ${id} AND owner_user_id = ${owner} AND removed_at IS NULL ${rowLock(sql, sql`FOR UPDATE`)}`,
            "worktree",
          );

          if (tree.removal_token) return yield* Effect.fail(new Invalid("worktree cleanup already in progress"));

          yield* checkCheckoutAvailable(sql, tree.worker_id, tree.path);

          if (tree.external) return yield* Effect.fail(new Invalid("external worktrees cannot be removed"));

          const state = yield* one(
            yield* sql<WorktreeLifecycleRow>`${snapshot(sql)} WHERE w.id=${id} AND w.owner_user_id=${owner}`.pipe(
              lifecycleRows(sql),
            ),
            "worktree",
          );

          if (state.busy) return yield* Effect.fail(new Invalid("a thread is still using this worktree"));

          if (policyMatches && !policyMatches(state))
            return yield* Effect.fail(new Invalid("The cleanup policy no longer matches"));

          if (tree.detached_commit || tree.branch !== removal.target?.branch) {
            removal.deleteArchivedBranch = false;
            removal.trackBranchForCleanup = false;
          }

          if (removal.deleteArchivedBranch) {
            removal.deleteArchivedBranch =
              (yield* lockBranchAdmission(sql, tree.worker_id)) && (yield* lockArchivedBranchUsers(sql, tree));
          }

          const bytes = toBinary(CommandSchema, message);
          yield* sql`UPDATE worktrees SET removal_token = ${message.commandId},
          branch_cleanup_authorized = ${removal.deleteArchivedBranch}, removal_started_at = ${databaseNow(sql)}, removal_command = ${bytes} WHERE id = ${id}`;

          return { ...state, removal_command: bytes, removal_token: message.commandId };
        }),
      ),

    requirePendingRemoval: (row: WorktreeLifecycleRow, token: string) =>
      Effect.gen(function* () {
        if (!(yield* lockedOwnerModule(sql, row.owner_user_id, "threads")))
          return yield* Effect.fail(new Invalid(moduleDisabledMessage("threads")));

        const pending = yield* sql`SELECT id FROM worktrees WHERE id=${row.id} AND owner_user_id=${row.owner_user_id}
          AND removal_token=${token} AND removed_at IS NULL AND NOT external ${rowLock(sql)}`;

        if (!pending.length) return yield* Effect.fail(new Invalid("This worktree removal is no longer pending."));
      }),

    lockRemovalBranch: (row: WorktreeLifecycleRow, token: string) =>
      Effect.gen(function* () {
        if (!(yield* lockArchivedBranchUsers(sql, row))) return false;

        const trees = yield* sql`SELECT id FROM worktrees WHERE id=${row.id} AND owner_user_id=${row.owner_user_id}
          AND removed_at IS NULL AND removal_token=${token}
          AND branch_cleanup_authorized AND NOT external AND branch=${row.branch} AND detached_commit=''`;

        return trees.length !== 0;
      }),

    finishWorktreeRemoval: (
      owner: string,
      id: string,
      token: string,
      branchDeleted: boolean,
      cleanupCandidate = false,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql`UPDATE worktrees SET removed_at = ${databaseNow(sql)}, removal_token = NULL,
          branch_cleanup_authorized = false, branch_cleanup_source = CASE WHEN ${cleanupCandidate} THEN removal_command END, removal_command = NULL,
          removal_started_at = NULL WHERE id = ${id} AND owner_user_id = ${owner}
          AND removal_token = ${token} AND removed_at IS NULL RETURNING id`;

          if (!rows.length) return [];

          if (isSqlite(sql))
            yield* sql`DELETE FROM autoresearch_worktrees WHERE owner_user_id=${owner} AND worktree_id=${id}`;
          yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, details)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, 'worktree.removed', 'worktree', ${id},
            ${JSON.stringify({ commandId: token, branchDeleted })})`;
          const threads = yield* sql<{ id: string }>`SELECT id FROM threads WHERE worktree_id = ${id}`;

          return threads.map((t) => t.id);
        }),
      ),

    cancelWorktreeRemoval: (owner: string, id: string, token: string) =>
      sql`UPDATE worktrees SET removal_token = NULL, removal_command = NULL, removal_started_at = NULL, branch_cleanup_authorized = false
        WHERE id = ${id} AND owner_user_id = ${owner} AND removal_token = ${token}`.pipe(Effect.asVoid),
  };
}
