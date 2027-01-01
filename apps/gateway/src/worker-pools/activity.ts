import { SqlClient } from "effect/sql";
import { coreState, InvalidError } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { databaseNow } from "../store/storage-sql.ts";

type Activity = { busy: boolean; linkOnly: boolean; needsWake: boolean; hasThreads: boolean; lastActiveMs: number };

type Snapshot = { wake: number; held: number; assigned: number; last_activity: string | null };

/** A schedule can be bound to the workspace even before its first thread exists. */
function dueSchedule(sql: SqlClient.SqlClient) {
  return sql`EXISTS (
    SELECT 1 FROM schedules s LEFT JOIN schedule_worktree_preparations p
      ON p.schedule_id=s.id AND s.version=p.schedule_version
    WHERE s.status='active' AND (s.next_run_at<=${databaseNow(sql)} OR s.occurrence_at IS NOT NULL)
      AND s.project_id=l.project_id AND (
        s.thread_id IN (SELECT id FROM assigned)
        OR l.workspace_id=p.workspace_id
        OR l.workspace_id=s.new_thread->>'workspaceId'
        OR s.new_thread->>'parentThreadId' IN (SELECT id FROM assigned)
      )
  )`;
}

function wakeWork(sql: SqlClient.SqlClient, worker: string) {
  return sql`
    EXISTS (SELECT 1 FROM worker_commands WHERE worker_id=${worker} AND status IN ('pending','delivered'))
    OR EXISTS (SELECT 1 FROM turns WHERE thread_id IN (SELECT id FROM assigned) AND status IN ('queued','running'))
    OR EXISTS (SELECT 1 FROM assigned WHERE status IN ('creating','running') OR rewind_pending_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM turn_steers WHERE thread_id IN (SELECT id FROM assigned) AND status IN ('pending','accepted'))
    OR EXISTS (SELECT 1 FROM interaction_requests WHERE thread_id IN (SELECT id FROM assigned) AND answer_delivery='pending')
    OR EXISTS (SELECT 1 FROM background_task_notes WHERE thread_id IN (SELECT id FROM assigned)
      AND status IN ('waiting','steering') AND wake)
    OR EXISTS (SELECT 1 FROM goals WHERE thread_id IN (SELECT id FROM assigned) AND status='active')
    OR EXISTS (SELECT 1 FROM transfers WHERE state NOT IN ('done','aborted') OR cleanup_pending)
    OR EXISTS (SELECT 1 FROM computer_move_files WHERE owner_user_id=l.owner_user_id AND worker_id=${worker} AND state<>'done')
    OR EXISTS (SELECT 1 FROM workspace_copy_jobs WHERE owner_user_id=l.owner_user_id
      AND (target_ref=${worker} OR source_ref=l.workspace_id) AND status IN ('queued','copying','finishing','waiting'))
    OR ${dueSchedule(sql)}`;
}

/** Keep an online worker for ongoing work and questions. A pending question by itself needs no cold start. */
function holdWork(sql: SqlClient.SqlClient, worker: string) {
  return sql`
    EXISTS (SELECT 1 FROM autoresearch_runs r WHERE r.owner_user_id=l.owner_user_id AND r.status='running'
      AND r.project_id=l.project_id AND (
        r.state_json->>'workerId'=${worker}
        OR EXISTS (SELECT 1 FROM json_each(r.state_json,'$.run.config.fleet.workspaceIds') w WHERE l.workspace_id=w.value)
        OR EXISTS (SELECT 1 FROM json_each(r.state_json,'$.run.infrastructure.nodes') n WHERE n.value->>'workerId'=${worker})
        OR EXISTS (SELECT 1 FROM json_each(r.state_json,'$.poolRequests') q WHERE l.request_id=q.value)
      )) OR
    EXISTS (SELECT 1 FROM assigned WHERE status='waiting_input' OR transfer_pending_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM interaction_requests WHERE thread_id IN (SELECT id FROM assigned) AND status='pending')
    OR EXISTS (SELECT 1 FROM thread_items WHERE thread_id IN (SELECT id FROM assigned) AND status='in_progress')
    OR EXISTS (SELECT 1 FROM thread_provider_switches WHERE thread_id IN (SELECT id FROM assigned) AND state='preparing')
    OR EXISTS (SELECT 1 FROM background_task_notes WHERE thread_id IN (SELECT id FROM assigned)
      AND status IN ('waiting','steering'))
    OR EXISTS (SELECT 1 FROM agent_bus_calls WHERE (status='requested' OR notify_status IN ('pending','steering'))
      AND (source_thread_id IN (SELECT id FROM assigned) OR target_thread_id IN (SELECT id FROM assigned)))
    OR EXISTS (SELECT 1 FROM computer_moves WHERE owner_user_id=l.owner_user_id AND kind='thread'
      AND item_id IN (SELECT id FROM assigned) AND state NOT IN ('done','aborted'))
    OR EXISTS (SELECT 1 FROM workspace_copies WHERE owner_user_id=l.owner_user_id
      AND (worker_id=${worker} OR source_ref=l.workspace_id) AND status IN ('writing','committed'))
    OR EXISTS (SELECT 1 FROM worktrees WHERE worker_id=${worker} AND removal_token IS NOT NULL)
    OR EXISTS (SELECT 1 FROM bot_harness_turns WHERE worker_id=${worker} AND finished_at IS NULL)
    OR EXISTS (SELECT 1 FROM import_runs WHERE owner_user_id=l.owner_user_id AND worker_id=${worker} AND status='running')`;
}

/** One SQLite snapshot. Heartbeats and the lease manager's own state changes do not reset the idle clock. */
export async function poolActivity(core: GatewayCore, workerId: string): Promise<Activity> {
  const { actions, options } = core[coreState];

  const [row] = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<Snapshot>`
    WITH assigned AS (
      SELECT id,status,updated_at,rewind_pending_id,transfer_pending_id FROM threads
      WHERE owner_user_id=${options.userId} AND worker_id=${workerId}
    ), transfers AS (
      SELECT state,cleanup_pending,updated_at FROM thread_transfers WHERE owner_user_id=${options.userId}
        AND (source_worker_id=${workerId} OR target_worker_id=${workerId})
    ), activity(at) AS (
      SELECT updated_at FROM assigned
      UNION ALL SELECT updated_at FROM transfers
      UNION ALL SELECT last_used_at FROM worktrees WHERE owner_user_id=${options.userId} AND worker_id=${workerId}
      UNION ALL SELECT max(queued_at,coalesce(started_at,queued_at),coalesce(completed_at,queued_at))
        FROM turns WHERE thread_id IN (SELECT id FROM assigned)
      UNION ALL SELECT coalesce(completed_at,created_at) FROM worker_commands
        WHERE thread_id IN (SELECT id FROM assigned) AND worker_id=${workerId}
      UNION ALL SELECT coalesce(answered_at,created_at) FROM interaction_requests WHERE thread_id IN (SELECT id FROM assigned)
      UNION ALL SELECT updated_at FROM background_task_notes WHERE thread_id IN (SELECT id FROM assigned)
    )
    SELECT (${wakeWork(sql, workerId)}) AS wake, (${holdWork(sql, workerId)}) AS held,
      EXISTS (SELECT 1 FROM assigned) AS assigned, (SELECT max(at) FROM activity) AS last_activity
    FROM worker_pool_leases l JOIN workers w ON w.id=l.worker_id AND w.owner_user_id=l.owner_user_id
    WHERE l.worker_id=${workerId} AND l.owner_user_id=${options.userId}`,
    ),
  );

  if (!row) throw new InvalidError("Pool worker not found.");
  const connection = core.link.connections.get(workerId);
  const lastActiveMs = row.last_activity ? Date.parse(row.last_activity) : 0;

  if (!Number.isFinite(lastActiveMs)) throw new InvalidError("The worker's last activity is unknown.");

  const durable = Boolean(row.wake || row.held);
  const linkOnly = !durable && Boolean(connection && !connection.idle);

  return {
    busy: durable || linkOnly,
    linkOnly,
    needsWake: Boolean(row.wake),
    hasThreads: Boolean(row.assigned),
    lastActiveMs,
  };
}
