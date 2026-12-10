import type { AgentToolCall } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { callerMode } from "./agent-bus-queries.ts";
import { lockedOwnerModule } from "./module-access.ts";
import type { ThreadRow } from "./rows.ts";
import { rowLock } from "./storage-sql.ts";
import { threadRows } from "./thread-record.ts";

export function threadMemoryAccess(
  call: AgentToolCall,
  userId: string,
  workerId: string,
  instanceId: string,
  registrationEpoch: bigint,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!(yield* lockedOwnerModule(sql, userId, "threads"))) return;

    const [thread] = yield* sql<ThreadRow>`SELECT t.* FROM threads t
          JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
          JOIN workers w ON w.id=t.worker_id JOIN worker_connections l ON l.worker_id=w.id
          JOIN turns u ON u.thread_id=t.id AND u.id=${call.turnId}
          WHERE t.id=${call.threadId} AND t.owner_user_id=${userId}
            AND t.worker_id=${workerId} AND t.runtime='worker' AND t.memory_audience=''
            AND l.instance_id=${instanceId} AND l.epoch=${registrationEpoch}
            AND (w.owner_user_id IS NULL OR w.owner_user_id=t.owner_user_id)
            AND w.revoked_at IS NULL AND w.archived_at IS NULL AND p.kind='project' AND p.archived_at IS NULL
            AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.rewind_pending_id IS NULL AND t.moved_to IS NULL
            AND u.status='running' AND u.rewind_id IS NULL ${rowLock(sql, sql`FOR SHARE OF t,u,w,l,p`)}`.pipe(
      threadRows(sql),
    );

    if (!thread) return;

    const mode = yield* callerMode(sql, call, thread);

    return { projectId: thread.project_id, canWrite: mode !== "read_only" };
  });
}
