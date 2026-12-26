import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { AutomatedAccess } from "./automated-permissions.ts";
import { researchContinuation } from "./autoresearch-preserve.ts";
import { queueResearchTrees } from "./autoresearch-worktrees.ts";
import { Invalid } from "./errors.ts";
import { isSqlite } from "./storage-sql.ts";
import { archiveBusy } from "./thread-merge-archive.ts";

export function bindResearchThread(
  sql: SqlClient.SqlClient,
  owner: string,
  thread: string,
  tree: string | null,
  research: NonNullable<AutomatedAccess["research"]>,
) {
  return Effect.gen(function* () {
    if (research.role === "planner") {
      yield* sql`INSERT INTO autoresearch_threads(owner_user_id,thread_id,role,worktree_id,archive_done)
        VALUES (${owner},${thread},'planner',${tree},1)`;

      return;
    }

    // Worktree preparation happens before this transaction. Recheck the claim
    // so that a late create cannot introduce an orphan after Stop or Delete.
    const rows = yield* sql`INSERT INTO autoresearch_threads(owner_user_id,thread_id,run_id,role,worktree_id)
      SELECT r.owner_user_id,t.id,r.id,${research.role},${tree}
      FROM autoresearch_runs r JOIN threads t ON t.owner_user_id=r.owner_user_id AND t.project_id=r.project_id
      WHERE r.owner_user_id=${owner} AND r.id=${research.runId} AND t.id=${thread}
        AND r.status IN ('running','paused') AND r.state_json->>'requestId'=t.creation_request_id
        AND t.workspace_id=r.state_json->>'$.run.config.workspaceId' AND t.worker_id=r.state_json->>'workerId'
      RETURNING thread_id`;

    if (!rows.length) return yield* Effect.fail(new Invalid("The research run changed. Refresh the list."));
    yield* queueResearchTrees(owner, research.runId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  });
}

export function pendingResearchArchives(owner: string, after: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return [];

    return yield* sql<{ id: string }>`SELECT DISTINCT a.run_id AS id FROM autoresearch_threads a
      JOIN autoresearch_runs r ON r.id=a.run_id AND r.owner_user_id=a.owner_user_id
      WHERE a.owner_user_id=${owner} AND a.archive_done=0 AND a.run_id>${after}
        AND r.status IN ('completed','stopped','failed')
      ORDER BY a.run_id LIMIT 16`;
  });
}

export function researchThreads(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{
      id: string;
      archived: number;
      deleted: number;
      done: number;
      busy: number;
      children: number;
      preserve: number;
    }>`SELECT t.id,t.archived_at IS NOT NULL AS archived,t.deleted_at IS NOT NULL AS deleted,a.archive_done AS done,
      EXISTS (SELECT 1 FROM threads c WHERE c.parent_thread_id=t.id AND c.deleted_at IS NULL) AS children,
      (t.status NOT IN ('idle','failed','archived') OR t.transfer_pending_id IS NOT NULL OR ${archiveBusy(sql)}
        OR EXISTS (SELECT 1 FROM thread_provider_switches p WHERE p.thread_id=t.id AND p.state='preparing')
        OR EXISTS (SELECT 1 FROM thread_secrets s WHERE s.thread_id=t.id AND s.status='pending')) AS busy,
      (t.project_id<>r.project_id OR t.workspace_id IS NOT r.state_json->>'$.run.config.workspaceId'
        OR t.worker_id IS NOT r.state_json->>'workerId' OR (a.worktree_id IS NOT NULL AND t.worktree_id IS NOT a.worktree_id)
        OR ${researchContinuation(sql)}) AS preserve
      FROM autoresearch_threads a JOIN threads t ON t.owner_user_id=a.owner_user_id AND t.id=a.thread_id
      JOIN autoresearch_runs r ON r.owner_user_id=a.owner_user_id AND r.id=a.run_id
      WHERE a.owner_user_id=${owner} AND a.run_id=${id} AND r.status IN ('completed','stopped','failed')`;
  });
}

export function finishResearchArchive(owner: string, threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE autoresearch_threads SET archive_done=1
      WHERE owner_user_id=${owner} AND thread_id=${threadId} AND run_id IS NOT NULL`;
  });
}

export function researchDeleted(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT 1 FROM autoresearch_deleted WHERE owner_user_id=${owner} AND id=${id}`;

    return rows.length !== 0;
  });
}

export function removeResearch(owner: string, id: string, revision: number) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql`DELETE FROM autoresearch_runs WHERE owner_user_id=${owner} AND id=${id}
      AND revision=${revision} AND status IN ('completed','stopped','failed') RETURNING id`;

    if (!rows.length) return yield* Effect.fail(new Invalid("The research run changed. Refresh the list."));

    yield* sql`INSERT INTO autoresearch_deleted(owner_user_id,id) VALUES (${owner},${id.toLowerCase()})`;
  });
}
