import type { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ThreadRow } from "../store/rows.ts";
import { rowLock } from "../store/storage-sql.ts";
import { createWorktree } from "./workspace.ts";
import { discoveredId } from "./discovery.ts";
import { InvalidError } from "../errors.ts";
import type { WorktreeHost } from "./ports.ts";

/**
 * The new checkout of a removed worktree's continuation. Its id follows from the request, so the worktree registered
 * by an attempt that failed before creating the thread is found and reused by the retry instead of left unused.
 */

export interface ContinuationWorktree {
  readonly id: string;
  readonly path: string;
}

const UNAVAILABLE = "The new worktree for this request is no longer available. Try again.";

/** An earlier attempt's worktree, when one was registered; it must still be live, in place and unused. */
export async function registeredContinuationWorktree(
  host: WorktreeHost,
  source: ThreadRow,
  requestId: string,
): Promise<ContinuationWorktree | undefined> {
  const id = discoveredId(source.workspace_id ?? "", requestId);

  const rows = await host.actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql<{ id: string; path: string; unavailable: boolean | number }>`SELECT w.id, w.path,
          (w.removed_at IS NOT NULL OR w.removal_token IS NOT NULL OR w.external
            OR w.project_id<>${source.project_id} OR w.workspace_id<>${source.workspace_id}
            OR w.worker_id<>${source.worker_id}
            OR EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id=w.id)) AS unavailable
        FROM worktrees w WHERE w.id=${id} AND w.owner_user_id=${source.owner_user_id}`;
    }),
  );

  const row = rows[0];

  if (!row) return undefined;

  if (row.unavailable) throw new InvalidError(UNAVAILABLE);

  return { id: row.id, path: row.path };
}

/** The worker's Git query: call it outside a transaction. The row is registered as soon as Git succeeds. */
export async function createContinuationWorktree(
  host: WorktreeHost,
  request: ui.CreateThreadRequest,
  requestId: string,
): Promise<ContinuationWorktree> {
  const id = discoveredId(request.workspaceId, requestId);
  const { row } = await createWorktree(host, request, undefined, { id, commandId: `worktree-continuation/${id}` });

  return { id: row.id, path: row.path };
}

/** In the thread's transaction: nobody started removing or attached another thread to the prepared worktree. */
export async function liveContinuationWorktree(host: WorktreeHost, source: ThreadRow, worktree: ContinuationWorktree) {
  const rows = await host.actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql<{ id: string }>`SELECT id FROM worktrees
        WHERE id=${worktree.id} AND owner_user_id=${source.owner_user_id} AND path=${worktree.path}
          AND project_id=${source.project_id} AND workspace_id=${source.workspace_id}
          AND worker_id=${source.worker_id} AND NOT external
          AND removed_at IS NULL AND removal_token IS NULL
          AND NOT EXISTS (SELECT 1 FROM threads t WHERE t.worktree_id=worktrees.id) ${rowLock(sql, sql`FOR SHARE`)}`;
    }),
  );

  if (!rows.length) throw new InvalidError(UNAVAILABLE);
}
