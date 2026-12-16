import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "./errors.ts";
import type { ThreadRow } from "./rows.ts";
import { STARTED_BY_BOT } from "./thread-select.ts";
import { poolWorkerIds } from "./worker-pool-config.ts";

/** Project grants follow a thread. Only an unbound, private owner conversation may change projects. */
export function requireProjectSwitch(sql: SqlClient.SqlClient, thread: ThreadRow, turnId: string, workspaceId: string) {
  return Effect.gen(function* () {
    const [allowed] = yield* sql`SELECT 1 FROM threads t JOIN turns u ON u.thread_id=t.id
      WHERE t.id=${thread.id} AND t.kind='main' AND t.origin='user' AND t.memory_audience=''
        AND t.remote_parent_ref IS NULL AND t.fork_source_thread_id IS NULL AND t.transfer_pending_id IS NULL
        AND t.settings->>'agentRole' IS NULL AND t.settings->>'vaultGrantId' IS NULL
        AND NOT ${sql.literal(STARTED_BY_BOT)} AND t.worker_id NOT IN (${poolWorkerIds(sql)})
        AND NOT EXISTS (SELECT 1 FROM automation_threads a WHERE a.thread_id=t.id)
        AND u.id=${turnId} AND u.trigger='user' AND u.author_user_id=t.owner_user_id
        AND u.interrupt_reason IS NULL AND u.linked_call_id IS NULL AND json_type(u.input,'$.humanAuthored')='true'
        AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND s.status IN ('accepted','delivered','pending')
          AND (s.author_user_id IS NOT t.owner_user_id OR s.background_note))`;

    if (!allowed) return yield* Effect.fail(new Invalid("Start a private main thread in the intended project."));

    const [busy] = yield* sql`SELECT 1 WHERE
      EXISTS (SELECT 1 FROM threads WHERE parent_thread_id=${thread.id} OR fork_source_thread_id=${thread.id})
      OR EXISTS (SELECT 1 FROM turns WHERE thread_id=${thread.id} AND status='queued')
      OR EXISTS (SELECT 1 FROM schedules WHERE thread_id=${thread.id} AND status='active')
      OR EXISTS (SELECT 1 FROM interaction_requests WHERE thread_id=${thread.id} AND status='pending')
      OR EXISTS (SELECT 1 FROM thread_pull_requests WHERE thread_id=${thread.id} AND unlinked_at IS NULL)
      OR EXISTS (SELECT 1 FROM project_secret_leases WHERE thread_id=${thread.id})
      OR EXISTS (SELECT 1 FROM thread_secrets WHERE thread_id=${thread.id} AND status IN ('pending','saved'))
      OR EXISTS (SELECT 1 FROM bot_thread_watches WHERE target_thread_id=${thread.id} AND NOT delivered)`;

    if (busy)
      return yield* Effect.fail(
        new Invalid("This thread has linked work or secrets. Start a separate thread in the intended project."),
      );

    const [target] = yield* sql`SELECT 1 FROM project_workspaces ws JOIN projects p ON ws.project_id=p.id
      WHERE ws.id=${workspaceId} AND p.id<>${thread.project_id} AND ws.worker_id=${thread.worker_id}
        AND p.owner_user_id=${thread.owner_user_id} AND p.kind='project'
        AND p.archived_at IS NULL AND ws.archived_at IS NULL`;

    if (!target)
      return yield* Effect.fail(new Invalid("Choose an available workspace in another project on this worker."));
  });
}
