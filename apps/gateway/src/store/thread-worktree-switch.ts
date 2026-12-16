import { checkCheckoutAvailable } from "./checkout-commands.ts";
import { requireProjectSwitch } from "./project-switch-authority.ts";
import { placementThreadColumns } from "./thread-placement-query.ts";
import { withSqliteContext } from "@canopy/db/sqlite-client";
import { threadRows } from "./thread-record.ts";
import { databaseNow, isSqlite, secondsFromNow } from "./storage-sql.ts";
import { usesAcp } from "./worktree-session.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { callerMode } from "./agent-bus-queries.ts";
import { Invalid } from "./errors.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "./module-access.ts";
import type { ThreadRow } from "./rows.ts";
import { SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "./thread-sandbox.ts";

export interface WorktreeSwitchSource {
  owner: string;
  workerId: string;
  threadId: string;
  turnId: string;
  projectWorkspaceId?: string;
  pendingCallId?: string;
  expectedCwd: string;
  expectedWorktreeId: string | null;
}

/** Check authority before Git work and reacquire it for the final compare-and-set. Call inside a transaction. */
export function lockThreadWorktreeSource(source: WorktreeSwitchSource) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!(yield* lockedOwnerModule(sql, source.owner, "threads")))
      return yield* Effect.fail(new Invalid(moduleDisabledMessage("threads")));

    if (source.projectWorkspaceId && !isSqlite(sql))
      return yield* Effect.fail(new Invalid("This gateway cannot switch projects."));

    const query = isSqlite(sql)
      ? sql`SELECT ${placementThreadColumns(sql)} FROM threads s
      JOIN projects p ON p.id=s.project_id AND p.owner_user_id=s.owner_user_id
      JOIN project_workspaces ws ON ws.id=s.workspace_id AND ws.project_id=p.id AND ws.worker_id=s.worker_id
      JOIN workers w ON w.id=s.worker_id AND (w.owner_user_id IS NULL OR w.owner_user_id=s.owner_user_id)
      JOIN turns u ON u.id=${source.turnId} AND u.thread_id=s.id AND u.status='running' AND u.rewind_id IS NULL
        AND u.worktree_switch_source_cwd IS NULL
        AND NOT EXISTS (SELECT 1 FROM agent_bus_calls c WHERE c.source_thread_id=s.id AND c.source_turn_id=u.id
          AND c.tool='switch_worktree' AND c.status='completed' AND c.id IS NOT ${source.pendingCallId ?? null})
      WHERE s.id=${source.threadId} AND s.owner_user_id=${source.owner} AND s.worker_id=${source.workerId} AND s.runtime='worker'
      AND p.kind='project' AND p.archived_at IS NULL AND ws.archived_at IS NULL AND w.archived_at IS NULL AND w.revoked_at IS NULL
      AND s.archived_at IS NULL AND s.deleted_at IS NULL AND s.moved_to IS NULL AND s.preparation_fingerprint IS NULL AND s.rewind_pending_id IS NULL
      AND s.cwd=${source.expectedCwd} AND s.worktree_id IS ${source.expectedWorktreeId}
      AND (s.worktree_id IS NULL OR EXISTS (SELECT 1 FROM worktrees old WHERE old.id=s.worktree_id AND old.removed_at IS NULL AND old.removal_token IS NULL))`
      : sql`SELECT * FROM lock_thread_worktree_source(
      ${source.owner},${source.workerId},${source.threadId},${source.turnId},
      ${source.expectedCwd},${source.expectedWorktreeId})`;

    const [thread] = yield* sql<ThreadRow>`${query}`.pipe(threadRows(sql));

    if (!thread)
      return yield* Effect.fail(
        new Invalid("The turn has ended or its working directory changed. Switch from the next running turn."),
      );

    if (!isSqlite(sql) && usesAcp(thread.provider))
      return yield* Effect.fail(new Invalid("This gateway cannot switch ACP worktrees."));

    if (threadSandbox(thread)) return yield* Effect.fail(new Invalid(SANDBOX_DERIVATION_UNAVAILABLE));

    if ((yield* callerMode(sql, source, thread)) === "read_only")
      return yield* Effect.fail(new Invalid("Read-only turns cannot switch worktrees."));

    if (source.projectWorkspaceId) yield* requireProjectSwitch(sql, thread, source.turnId, source.projectWorkspaceId);

    const [busy] = yield* sql<{ goal: boolean; tasks: boolean }>`SELECT
      EXISTS (SELECT 1 FROM goals WHERE thread_id=${thread.id} AND status NOT IN ('achieved','cancelled')) AS goal,
      EXISTS (SELECT 1 FROM thread_items WHERE thread_id=${thread.id} AND type='background_task'
        AND status='in_progress') AS tasks`;

    if (busy?.goal)
      return yield* Effect.fail(new Invalid("Finish or clear this thread’s goal before switching worktrees."));

    if (busy?.tasks)
      return yield* Effect.fail(new Invalid("Finish this thread’s background tasks before switching worktrees."));

    return thread;
  });
}

interface Destination {
  cwd: string;
  worktree_id: string | null;
  branch: string;
  detached_commit: string;
}

type SwitchRequest = WorktreeSwitchSource & {
  destinationWorktreeId: string | null;
  expectedWorkspaceRoot: string;
  destinationProjectId?: string;
  expectedDestinationCwd?: string;
};

function sqliteSwitch(sql: SqlClient.SqlClient, thread: ThreadRow, input: SwitchRequest) {
  return Effect.gen(function* () {
    const projectId = input.destinationProjectId ?? thread.project_id;
    const workspaceId = input.projectWorkspaceId ?? thread.workspace_id;

    const [row] = yield* sql<Destination>`SELECT coalesce(dest.path,ws.root_path) AS cwd, dest.id AS worktree_id,
      CASE WHEN dest.id IS NOT NULL THEN dest.branch ELSE coalesce(h.branch,'') END AS branch,
      CASE WHEN dest.id IS NOT NULL THEN dest.detached_commit ELSE coalesce(h.detached_commit,'') END AS detached_commit
      FROM project_workspaces ws LEFT JOIN checkout_heads h ON h.workspace_id=ws.id
      LEFT JOIN worktrees dest ON dest.id=${input.destinationWorktreeId} AND dest.owner_user_id=${input.owner}
        AND dest.worker_id=ws.worker_id AND dest.workspace_id=ws.id AND dest.project_id=ws.project_id
        AND dest.removed_at IS NULL AND dest.removal_token IS NULL
      WHERE ws.id=${workspaceId} AND ws.project_id=${projectId} AND ws.worker_id=${input.workerId}
        AND ws.root_path=${input.expectedWorkspaceRoot} AND (${input.destinationWorktreeId} IS NULL OR dest.id IS NOT NULL)`;

    if (input.projectWorkspaceId && (!row || row.cwd !== input.expectedDestinationCwd || row.cwd === thread.cwd))
      return undefined;

    if (!row || (thread.cwd === row.cwd && thread.worktree_id === row.worktree_id)) return row;

    if (input.projectWorkspaceId) yield* checkCheckoutAvailable(sql, input.workerId, row.cwd);

    yield* sql`UPDATE turns SET worktree_switch_source_cwd=${thread.cwd} WHERE id=${input.turnId} AND thread_id=${thread.id}`;
    yield* withSqliteContext(
      sql,
      "canopy.switch_worktree_turn",
      input.turnId.toLowerCase(),
      sql`UPDATE threads SET project_id=${projectId},workspace_id=${workspaceId},cwd=${row.cwd},worktree_id=${row.worktree_id},
      settings=json_remove(settings,'$.branchNote'),pull_request_revision=pull_request_revision+1 WHERE id=${thread.id} AND owner_user_id=${input.owner}`,
    );
    yield* sql`INSERT INTO github_git_contexts(owner_user_id,thread_id,context) VALUES(${thread.owner_user_id},${thread.id},'{}')`;
    yield* sql`INSERT INTO github_detection_jobs(owner_user_id,thread_id,event_seq)
      SELECT owner_user_id,id,last_seq FROM threads WHERE id=${thread.id}
      ON CONFLICT(owner_user_id,thread_id) DO UPDATE SET event_seq=excluded.event_seq,requested=github_detection_jobs.requested+1,
        next_at=${databaseNow(sql)},active_until=${secondsFromNow(sql, 900)},lease_id=NULL,lease_until=NULL,detail='',cursors='{}'`;

    return row;
  });
}

export function switchThreadWorktree(input: SwitchRequest) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const source = yield* lockThreadWorktreeSource(input);

        const row = isSqlite(sql)
          ? yield* sqliteSwitch(sql, source, input)
          : (yield* sql<Destination>`
          SELECT * FROM switch_thread_worktree(${input.owner},${input.workerId},${input.threadId},
            ${input.turnId},${input.expectedCwd},${input.expectedWorktreeId},${input.destinationWorktreeId},${input.expectedWorkspaceRoot})`)[0];

        if (!row)
          return yield* Effect.fail(new Invalid("This worktree is unavailable. Refresh and choose a worktree."));

        return {
          cwd: row.cwd,
          worktreeId: row.worktree_id,
          branch: row.detached_commit ? "" : row.branch,
          detachedCommit: row.detached_commit,
        };
      }),
    );
  });
}
