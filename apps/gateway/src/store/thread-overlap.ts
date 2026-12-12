import { OVERLAP_CANDIDATES, OVERLAP_RECENT_SECONDS } from "@canopy/domain/thread-overlap";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ownerModule } from "./module-access.ts";
import { secondsFromNow } from "./storage-sql.ts";

export interface OverlapPlacement {
  id: string;
  worker_id: string;
  workspace_id: string;
  worktree_id: string | null;
  cwd: string;
  branch: string | null;
  detached_commit: string | null;
}

/** One owner and one worker. A project can contain multiple repositories, and a linked worktree may
 * have its own workspace. The worker verifies physical repository membership before comparing paths. */
export function overlapPlacements(owner: string, threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<OverlapPlacement>`
      WITH eligible AS MATERIALIZED (
        SELECT t.id, t.worker_id, t.workspace_id, t.worktree_id, t.cwd,
          coalesce(w.repo_root, ws.root_path) AS repo, ws.git_origin,
          coalesce(w.branch,h.branch) AS branch, coalesce(w.detached_commit,h.detached_commit) AS detached_commit,
          (t.status IN ('running','waiting_input') OR
            EXISTS(SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.status IN ('queued','running')) OR
            EXISTS(SELECT 1 FROM thread_items i WHERE i.thread_id=t.id AND i.type='background_task'
              AND i.status='in_progress')) AS working,
          coalesce((SELECT max(u.queued_at, coalesce(u.started_at,u.queued_at), coalesce(u.completed_at,u.queued_at))
            FROM turns u WHERE u.thread_id=t.id ORDER BY 1 DESC LIMIT 1), t.created_at) AS activity
        FROM threads t
        JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id AND p.kind='project'
        JOIN project_workspaces ws ON ws.id=t.workspace_id AND ws.project_id=p.id AND ws.worker_id=t.worker_id
        JOIN workers worker ON worker.id=t.worker_id AND (worker.owner_user_id IS NULL OR worker.owner_user_id=t.owner_user_id)
        LEFT JOIN worktrees w ON w.id=t.worktree_id AND w.owner_user_id=t.owner_user_id AND w.workspace_id=ws.id
          AND w.project_id=t.project_id AND w.worker_id=t.worker_id
        LEFT JOIN checkout_heads h ON h.workspace_id=t.workspace_id AND t.worktree_id IS NULL
        WHERE t.owner_user_id=${owner} AND t.worker_id=(SELECT worker_id FROM threads WHERE id=${threadId} AND owner_user_id=${owner})
          AND ${ownerModule(sql, owner, "threads")}
          AND worker.archived_at IS NULL AND worker.revoked_at IS NULL AND ws.archived_at IS NULL AND p.archived_at IS NULL
          AND t.runtime='worker' AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
          AND t.transfer_pending_id IS NULL AND t.preparation_fingerprint IS NULL AND t.cwd<>''
          AND (t.worktree_id IS NULL OR (w.id IS NOT NULL AND w.removed_at IS NULL AND w.removal_token IS NULL))
      )
      SELECT e.id, e.worker_id, e.workspace_id, e.worktree_id, e.cwd, e.branch, e.detached_commit
      FROM eligible e JOIN eligible selected ON selected.id=${threadId}
      WHERE e.id=selected.id OR e.working OR e.activity>=${secondsFromNow(sql, -OVERLAP_RECENT_SECONDS)}
      ORDER BY (e.id=selected.id) DESC,
        (e.workspace_id=selected.workspace_id OR e.repo=selected.repo OR (e.git_origin<>'' AND e.git_origin=selected.git_origin)) DESC,
        e.working DESC, row_number() OVER (PARTITION BY e.cwd ORDER BY e.working DESC, e.activity DESC, e.id),
        e.activity DESC, e.id
      LIMIT ${OVERLAP_CANDIDATES + 2}`;

    const [target, ...peers] = rows;

    return { target, peers: peers.slice(0, OVERLAP_CANDIDATES), incomplete: peers.length > OVERLAP_CANDIDATES };
  });
}
