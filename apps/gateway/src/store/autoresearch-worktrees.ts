import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { activeResearchThread, researchContinuation } from "./autoresearch-preserve.ts";
import { ownerModule } from "./module-access.ts";
import { isSqlite } from "./storage-sql.ts";
import { archiveBusy } from "./thread-merge-archive.ts";
import type { WorktreeRow } from "./worktrees.ts";

// Only an inactive checkout can become due. Repeated archive passes must never reset a retry
// deadline or re-enable removal for a conversation the owner has taken over.
const retained = Number.MAX_SAFE_INTEGER;
const inactive = retained - 1;

/** Called in the same transaction that records the execution thread, archives it or deletes the run. */
export function queueResearchTrees(owner: string, run: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return;

    yield* sql`INSERT INTO autoresearch_worktrees(worktree_id,owner_user_id,thread_id,branch,base_commit,path,next_attempt_at)
      SELECT w.id,a.owner_user_id,a.thread_id,w.branch,w.base_commit,w.path,
        CASE WHEN r.status IN ('completed','stopped','failed') AND (t.archived_at IS NOT NULL OR t.deleted_at IS NOT NULL)
          THEN ${Date.now()} ELSE ${inactive} END
      FROM autoresearch_threads a
      JOIN autoresearch_runs r ON r.owner_user_id=a.owner_user_id AND r.id=a.run_id
      JOIN threads t ON t.owner_user_id=a.owner_user_id AND t.id=a.thread_id AND t.project_id=r.project_id
      JOIN worktrees w ON w.owner_user_id=t.owner_user_id AND w.id=a.worktree_id AND w.project_id=t.project_id
        AND w.workspace_id=t.workspace_id AND w.worker_id=t.worker_id AND w.path=t.cwd
      WHERE a.owner_user_id=${owner} AND a.run_id=${run} AND a.role<>'planner'
        AND t.worktree_id=w.id AND t.kind='main' AND t.origin='user' AND t.fork_source_thread_id IS NULL
        AND NOT w.external AND w.removed_at IS NULL
      ON CONFLICT(worktree_id) DO UPDATE SET next_attempt_at=excluded.next_attempt_at
        WHERE autoresearch_worktrees.owner_user_id=excluded.owner_user_id
          AND autoresearch_worktrees.thread_id=excluded.thread_id
          AND autoresearch_worktrees.next_attempt_at=${inactive} AND excluded.next_attempt_at<${inactive}`;
  });
}

/** Unlinking a continued conversation must not hand its checkout to generic force cleanup. */
export function retainResearchTree(owner: string, thread: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`UPDATE autoresearch_worktrees SET next_attempt_at=${retained}
      WHERE owner_user_id=${owner} AND thread_id=${thread}`;
  });
}

/** Only Canopy's acknowledged rename of its provisional branch can update the frozen name. */
export function renameResearchTree(tree: WorktreeRow, branch: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return;

    yield* sql`UPDATE autoresearch_worktrees SET branch=${branch}
      WHERE worktree_id=${tree.id} AND owner_user_id=${tree.owner_user_id} AND branch=${tree.branch}
        AND EXISTS (SELECT 1 FROM worktrees w WHERE w.id=${tree.id} AND w.branch_source='generated'
          AND w.provisional_branch=${tree.branch} AND w.branch=${branch} AND w.removal_token IS NULL)`;
  });
}

/** Empty ticks only read the due index. Claim a bounded batch before any worker calls, including on restart. */
export function dueResearchTrees(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return [];
    const now = Date.now();
    const due = sql`owner_user_id=${owner} AND next_attempt_at<=${now} AND ${ownerModule(sql, owner, "threads")}`;

    if (!(yield* sql`SELECT 1 FROM autoresearch_worktrees WHERE ${due} LIMIT 1`).length) return [];

    return yield* sql<{ worktree_id: string }>`UPDATE autoresearch_worktrees SET next_attempt_at=${now + 60 * 60_000}
      WHERE worktree_id IN (SELECT worktree_id FROM autoresearch_worktrees WHERE ${due}
        ORDER BY next_attempt_at LIMIT 4) RETURNING worktree_id`;
  });
}

/** Repeated inside the removal transaction after the Git scan. A closed sharing thread still counts. */
export function exclusiveResearchTree(tree: WorktreeRow) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql`SELECT 1 FROM autoresearch_worktrees a
      JOIN worktrees w ON w.id=a.worktree_id AND w.owner_user_id=a.owner_user_id
      JOIN workers worker ON worker.id=w.worker_id AND worker.owner_user_id=a.owner_user_id
      JOIN projects p ON p.id=w.project_id AND p.owner_user_id=a.owner_user_id
      JOIN threads t ON t.id=a.thread_id AND t.owner_user_id=a.owner_user_id AND t.worktree_id=w.id
        AND t.project_id=w.project_id AND t.workspace_id=w.workspace_id AND t.worker_id=w.worker_id AND t.cwd=w.path
      WHERE a.owner_user_id=${tree.owner_user_id} AND w.id=${tree.id} AND a.next_attempt_at<${inactive}
        AND a.branch=w.branch AND a.path=w.path AND a.base_commit=w.base_commit
        AND w.worker_id=${tree.worker_id} AND w.workspace_id=${tree.workspace_id} AND w.project_id=${tree.project_id}
        AND w.path=${tree.path} AND w.repo_root=${tree.repo_root} AND w.location=${tree.location}
        AND w.base_commit=${tree.base_commit} AND w.base_ref=${tree.base_ref} AND w.branch=${tree.branch}
        AND w.detached_commit='' AND NOT w.external AND w.base_commit<>'' AND w.removed_at IS NULL
        AND worker.revoked_at IS NULL AND worker.archived_at IS NULL
        AND (t.archived_at IS NOT NULL OR t.deleted_at IS NOT NULL)
        AND t.transfer_pending_id IS NULL AND NOT ${archiveBusy(sql)}
        AND NOT ${researchContinuation(sql)} AND NOT ${activeResearchThread(sql)}
        AND NOT EXISTS (SELECT 1 FROM threads child WHERE child.parent_thread_id=t.id AND child.deleted_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=t.id AND s.state='preparing')
        AND NOT EXISTS (SELECT 1 FROM thread_secrets s WHERE s.thread_id=t.id AND s.status='pending')
        AND NOT EXISTS (SELECT 1 FROM autoresearch_threads r WHERE r.worktree_id=w.id AND r.thread_id<>t.id)
        AND NOT EXISTS (SELECT 1 FROM worktree_branch_usage u WHERE u.worktree_id=w.id AND u.thread_id<>t.id)
        AND NOT EXISTS (SELECT 1 FROM project_workspaces ws WHERE ws.worker_id=w.worker_id
          AND instr(branch_cleanup_path_key(ws.root_path,worker.os),branch_cleanup_path_key(w.path,worker.os))=1)
        AND NOT EXISTS (SELECT 1 FROM worktrees other WHERE other.worker_id=w.worker_id AND other.id<>w.id
          AND other.removed_at IS NULL AND (
            lower(other.base_ref) IN (lower(w.branch),'refs/heads/' || lower(w.branch)) OR
            canopy_remote_branch(other.base_ref)=lower(w.branch) OR
            instr(branch_cleanup_path_key(other.path,worker.os),branch_cleanup_path_key(w.path,worker.os))=1 OR
            instr(branch_cleanup_path_key(other.repo_root,worker.os),branch_cleanup_path_key(w.path,worker.os))=1))
        AND NOT EXISTS (SELECT 1 FROM thread_transfers x WHERE (x.source_worktree_id=w.id OR x.target_worktree_id=w.id)
          AND (x.state IN ('preparing','prepared','committed') OR x.cleanup_pending))
        AND NOT EXISTS (SELECT 1 FROM computer_move_files f WHERE f.worktree_id=w.id AND f.state<>'done')
        AND NOT EXISTS (SELECT 1 FROM project_agent_role_legacy_sources l WHERE l.worktree_id=w.id)
        AND NOT EXISTS (SELECT 1 FROM schedule_worktree_preparations s WHERE s.worktree_id=w.id)`;

    return rows.length !== 0;
  });
}
