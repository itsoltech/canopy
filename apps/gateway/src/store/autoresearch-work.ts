import type { ResearchConfig } from "@canopy/domain/autoresearch";
import { harnessOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { lastMessage } from "./agent-bus-queries.ts";
import { isSqlite } from "./storage-sql.ts";

// A baseline is a transient command sent before the first thread exists. Apply the same lease
// checks as thread admission, inside the transaction that admits the run or its next step.
export function researchPlacement(owner: string, worker: string, root: string, config: ResearchConfig) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const provider = harnessOf(config.provider);

    if (!provider) return false;

    const [available] = yield* sql`
      SELECT 1 FROM project_workspaces ws JOIN projects p ON ws.project_id=p.id
        JOIN workers w ON w.id=ws.worker_id AND w.owner_user_id=p.owner_user_id
      WHERE p.owner_user_id=${owner} AND p.id=${config.projectId} AND w.id=${worker}
        AND ws.id=${config.workspaceId} AND ws.root_path=${root}
        AND ws.archived_at IS NULL AND p.archived_at IS NULL AND NOT p.config_deleted
        AND w.archived_at IS NULL AND w.revoked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM worker_pool_leases l WHERE l.worker_id=w.id AND (
          l.state<>'ready' OR l.owner_user_id<>p.owner_user_id OR l.project_id IS NOT p.id
          OR l.workspace_id IS NOT ws.id OR l.provider<>${provider} OR l.profile_id<>${config.profileId || "native"}
        ))`;

    return !!available;
  });
}

export function runningResearch(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return [];

    return yield* sql<{ id: string }>`SELECT id FROM autoresearch_runs
      WHERE owner_user_id=${owner} AND status='running' ORDER BY updated_at,id`;
  });
}

// Read the exact response, never the latest message in a thread the owner can also use.
export function researchReply(owner: string, threadId: string, requestId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [turn] = yield* sql<{ id: string; status: string }>`
      SELECT u.id,u.status FROM turns u JOIN threads t ON t.id=u.thread_id
      WHERE t.id=${threadId} AND t.owner_user_id=${owner} AND t.archived_at IS NULL
        AND t.deleted_at IS NULL AND u.client_request_id=${requestId} AND u.rewind_id IS NULL`;

    if (!turn || turn.status !== "completed") return { status: turn?.status, text: "" };

    return { status: turn.status, text: yield* lastMessage(sql, threadId, turn.id) };
  });
}

// Workers used solely for measurements do not run the coordinator’s agent profile.
export function evaluatorPlacement(owner: string, project: string, workspace: string, worker: string, root: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ lease: string | null }>`SELECT l.id AS lease FROM project_workspaces ws
   JOIN projects p ON ws.project_id=p.id
   JOIN workers w ON w.id=ws.worker_id AND w.owner_user_id=p.owner_user_id
   LEFT JOIN worker_pool_leases l ON l.worker_id=w.id
   WHERE p.owner_user_id=${owner} AND p.id=${project} AND w.id=${worker}
    AND ws.id=${workspace} AND ws.root_path=${root}
    AND ws.archived_at IS NULL AND p.archived_at IS NULL AND NOT p.config_deleted
    AND w.archived_at IS NULL AND w.revoked_at IS NULL
    AND (l.id IS NULL OR (l.state='ready' AND l.owner_user_id=p.owner_user_id
      AND l.project_id=p.id AND l.workspace_id=ws.id))`;

    return row;
  });
}
