import type { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { lockedOwnerModule } from "./module-access.ts";
import { rowLock, isSqlite } from "./storage-sql.ts";
import { forkPoint, lockThreadCreationRequest } from "./thread-create.ts";

export function readForkPoint(owner: string, request: ui.CreateThreadRequest) {
  return SqlClient.SqlClient.use((sql) => forkPoint(sql, owner, request));
}

export interface RemoteParent {
  ref: string;
  kind: string;
  instructions: string;
  interactions: string;
  permissionModeNote?: string;
}

export function saveRemoteParent(threadId: string, parent: RemoteParent) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE threads SET remote_parent_ref=${parent.ref},remote_parent_kind=${parent.kind},interaction_route=${parent.interactions},settings=${isSqlite(sql) ? sql`json_set(settings,'$.instructions',${parent.instructions})` : sql`settings || ${JSON.stringify({ instructions: parent.instructions })}::jsonb`} WHERE id=${threadId}`;
  });
}

export function claimedThreadCreation(owner: string, requestId: string) {
  return SqlClient.SqlClient.use((sql) => lockThreadCreationRequest(sql, owner, requestId));
}

export function claimThreadCreationRecovery(owner: string, threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!(yield* lockedOwnerModule(sql, owner, "threads"))) return [];
    yield* sql`SELECT id FROM threads WHERE id = ${threadId} ${rowLock(sql)}`;

    return yield* sql`UPDATE threads AS t SET status = 'creating', status_detail = NULL
        WHERE t.id = ${threadId} AND t.runtime = 'worker' AND t.provider_thread_id IS NULL
          AND t.owner_user_id=${owner}
          AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL
          AND (EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued'
            AND u.author_user_id IS NOT NULL AND u.trigger IN ('user', 'goal'))
            OR (t.status = 'creating' AND EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = t.id
              AND c.kind = 'createThread' AND c.status = 'expired' AND c.result->>'errorCode' = 'MODULE_DISABLED')))
          AND EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = t.id
            AND c.kind = 'createThread' AND c.status = 'expired')
          AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = t.id
            AND c.kind IN ('createThread', 'unloadThread') AND c.status IN ('pending', 'delivered'))
        RETURNING id`;
  });
}
