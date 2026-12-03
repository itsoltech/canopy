import { isSqlite, databaseNow, rowLock, uuidSet, textSet } from "./storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { NoticeLevel, ThreadEventSchema } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { insertEvent } from "./ingest-events.ts";
import { Invalid } from "./errors.ts";
import type { ThreadRow, TurnRow } from "./rows.ts";

/** The status panel needs only the authorized placement, including the recorded lifetime of its worktree. */
export function threadGitPlacement(owner: string, threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [thread] = yield* sql<{
      worker_id: string | null;
      cwd: string | null;
      archived: boolean;
      removed: boolean;
    }>`SELECT t.worker_id, t.cwd, t.archived_at IS NOT NULL AS archived, w.removed_at IS NOT NULL AS removed
       FROM threads t LEFT JOIN worktrees w ON w.id = t.worktree_id
       WHERE t.id = ${threadId} AND t.owner_user_id = ${owner} AND t.deleted_at IS NULL`;

    return thread && { ...thread, archived: Boolean(thread.archived), removed: Boolean(thread.removed) };
  });
}

/** Resolve checkout membership on the worker without spawning git for every thread. */
export function branchCheckoutPaths(worker: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{
      cwd: string;
    }>`SELECT cwd FROM threads WHERE worker_id=${worker} AND cwd IS NOT NULL
      UNION SELECT path FROM worktrees WHERE worker_id=${worker} AND removed_at IS NULL
      UNION SELECT root_path FROM project_workspaces WHERE worker_id=${worker}`;

    return rows.map((row) => row.cwd);
  });
}

/** Thread and worktree locks protect the short transaction that admits a checkout command. */
export type BranchCheckout = Pick<ThreadRow, "worker_id" | "worktree_id" | "cwd"> & { id?: string };

export function lockBranchCheckout(owner: string, target: BranchCheckout, paths: readonly string[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // Same order as queue/lifecycle admission. Lock all threads of this checkout, including subdirectories.
    const rows = yield* sql<ThreadRow>`SELECT * FROM threads
      WHERE worker_id=${target.worker_id} AND (
        id=${target.id ?? null} OR
        worktree_id=${target.worktree_id ?? null} OR
        cwd IN (${textSet(sql, paths)})
      ) ORDER BY id ${rowLock(sql, sql`FOR UPDATE`)}`;

    const current = rows.find((row) => row.id === target.id);

    if (
      target.id &&
      (!current ||
        current.cwd !== target.cwd ||
        current.deleted_at ||
        current.archived_at ||
        current.worktree_id !== target.worktree_id)
    )
      return yield* Effect.fail(new Invalid("The working directory changed. Refresh the thread."));

    if (rows.some((row) => row.owner_user_id !== owner))
      return yield* Effect.fail(new Invalid("Another owner's thread uses this directory. Choose a separate worktree."));
    const ids = rows.map((row) => row.id);

    const busy = yield* sql<{ has_goal: boolean }>`SELECT id,
      EXISTS (SELECT 1 FROM goals g WHERE g.thread_id=t.id AND g.status NOT IN ('achieved','cancelled')) AS has_goal
      FROM threads t WHERE t.id IN (${uuidSet(sql, ids)}) AND (
      t.status IN ('creating','running','waiting_input') OR t.transfer_pending_id IS NOT NULL OR
      EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.status IN ('queued','running')) OR
      EXISTS (SELECT 1 FROM interaction_requests i WHERE i.thread_id=t.id AND i.status='pending') OR
      EXISTS (SELECT 1 FROM thread_items i WHERE i.thread_id=t.id AND i.type='background_task' AND i.status='in_progress') OR
      EXISTS (SELECT 1 FROM goals g WHERE g.thread_id=t.id AND g.status NOT IN ('achieved','cancelled')) OR
      EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id AND c.status IN ('pending','delivered')
        AND c.kind IN ('startTurn','createThread','setGoal') AND c.expires_at>${databaseNow(sql)})) LIMIT 1`;

    if (busy[0]?.has_goal)
      return yield* Effect.fail(
        new Invalid("A thread in this directory has an open goal. Clear it before switching branches."),
      );

    if (busy.length)
      return yield* Effect.fail(new Invalid("A thread is using this directory. Wait for its turn to finish."));

    return ids;
  });
}

/** Consumed in the same transaction that durably queues the next turn's input. */
export function takeBranchNote(
  threadId: string,
  turnId: string,
  input: Pick<TurnRow["input"], "text" | "message" | "note" | "delivered" | "branchNote">,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE threads SET settings=${isSqlite(sql) ? sql`json_remove(settings,'$.branchNote')` : sql`settings-'branchNote'`} WHERE id=${threadId}`;
    const entries = Object.entries(input).filter(([, v]) => v !== undefined);

    const updated = !isSqlite(sql)
      ? sql`input || ${JSON.stringify(input)}::jsonb`
      : entries.length
        ? sql`json_set(input,${sql.csv(entries.map(([name, value]) => sql`${"$." + name},json(${JSON.stringify(value)})`))})`
        : sql`input`;

    yield* sql`UPDATE turns SET input=${updated} WHERE id=${turnId} AND thread_id=${threadId}`;
  });
}

export function branchSwitchNotices(ids: readonly string[], branch: string, originBranch?: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const note = originBranch
      ? `The user pulled origin/${originBranch} into branch ${branch}. Check the files before continuing.`
      : `The user switched this checkout to branch ${branch}. Check the files before continuing.`;

    const rows = yield* sql<{ id: string; last_seq: string }>`UPDATE threads SET last_seq=last_seq+1,
      settings=${isSqlite(sql) ? sql`json_set(settings,'$.branchNote',${note})` : sql`jsonb_set(settings,'{branchNote}',${JSON.stringify(note)}::jsonb)`}
      WHERE id IN (${uuidSet(sql, ids)}) AND deleted_at IS NULL RETURNING id, CAST(last_seq AS TEXT) AS last_seq`;

    const stored = [];

    for (const row of rows) {
      const event = create(ThreadEventSchema, {
        eventId: Bun.randomUUIDv7(),
        threadId: row.id,
        occurredAt: timestampNow(),
        body: {
          case: "notice",
          value: {
            level: NoticeLevel.INFO,
            code: originBranch ? "origin_pulled" : "branch_switched",
            message: originBranch ? `Pulled origin/${originBranch} by you` : `Branch switched to ${branch} by you`,
          },
        },
      });

      const seq = BigInt(row.last_seq);
      yield* insertEvent(sql, row.id, seq, event, "gateway");
      stored.push({ threadId: row.id, seq, event });
    }

    return stored;
  });
}

/** Persist a composer switch even when this checkout has no thread yet. */
export function saveWorkspaceBranch(
  owner: string,
  workspace: string,
  worktree: string,
  head: { branch: string; detachedCommit: string },
  rootPath: string,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (worktree) {
      yield* sql`UPDATE worktrees SET branch=coalesce(nullif(${head.branch},''),branch), detached_commit=${head.detachedCommit}
        WHERE id=${worktree} AND owner_user_id=${owner} AND workspace_id=${workspace}
        AND removed_at IS NULL`;
    } else {
      yield* sql`INSERT INTO checkout_heads (workspace_id,branch,detached_commit)
        SELECT ws.id,${head.branch},${head.detachedCommit} FROM project_workspaces ws JOIN projects p ON p.id=ws.project_id
        WHERE ws.id=${workspace} AND p.owner_user_id=${owner} AND ws.root_path=${rootPath} ON CONFLICT (workspace_id) DO UPDATE
        SET branch=EXCLUDED.branch,detached_commit=EXCLUDED.detached_commit,updated_at=${databaseNow(sql)}`;
    }
  });
}

/** Queue and cleanup take thread locks before this availability fence. */
export function lockBranchWorktree(owner: string, id: string, cwd: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{ path: string; removal_token: string | null }>`SELECT path,removal_token FROM worktrees
      WHERE id=${id} AND owner_user_id=${owner} AND removed_at IS NULL ${rowLock(sql, sql`FOR UPDATE`)}`;

    if (!rows[0] || rows[0].path !== cwd || rows[0].removal_token)
      return yield* Effect.fail(new Invalid("Worktree unavailable. Refresh and choose a worktree."));
  });
}
