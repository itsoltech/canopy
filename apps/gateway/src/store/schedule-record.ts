import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { isSqlite } from "./storage-sql.ts";
import type { ScheduleRow } from "./agent-bus-types.ts";

export function scheduleRows(sql: SqlClient.SqlClient) {
  return (query: Effect.Effect<readonly ScheduleRow[], SqlError.SqlError>) =>
    query.pipe(Effect.map(jsonRows(sql, "new_thread", "recent_runs")));
}

/** These values are compared or reinserted verbatim when an occurrence is fired. */
export function leaseColumns(sql: SqlClient.SqlClient) {
  return isSqlite(sql)
    ? sql`*`
    : sql`*,CAST(lease_until AS TEXT) AS lease_until,
    CAST(next_run_at AS TEXT) AS next_run_at,CAST(occurrence_at AS TEXT) AS occurrence_at`;
}

export function scheduleSelect(sql: SqlClient.SqlClient) {
  const aggregate = isSqlite(sql)
    ? sql`SELECT json_group_array(json_object('scheduledFor',r.scheduled_for, 'number',r.number,
      'threadId',coalesce(r.thread_id,''),'turnId',coalesce(r.turn_id,''),'workerId',coalesce(r.worker_id,''),
      'workspaceId',coalesce(r.workspace_id,''),'outcome',r.outcome,'createdAt',r.created_at) ORDER BY r.scheduled_for DESC)`
    : sql`SELECT coalesce(jsonb_agg(jsonb_build_object('scheduledFor', to_char(r.scheduled_for AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'number',r.number,'threadId',coalesce(r.thread_id::text,''),'turnId',coalesce(r.turn_id::text,''),
      'workerId',coalesce(r.worker_id::text,''),'workspaceId',coalesce(r.workspace_id::text,''),'outcome',r.outcome,
      'createdAt',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY r.scheduled_for DESC),'[]'::jsonb)`;

  return sql`SELECT s.*,p.owner_user_id,c.source_thread_id AS created_by_thread_id,(${aggregate}
    FROM (SELECT * FROM schedule_runs sr WHERE sr.schedule_id=s.id ORDER BY scheduled_for DESC LIMIT 5) r) AS recent_runs
    FROM schedules s JOIN projects p ON p.id=s.project_id LEFT JOIN threads t ON t.id=s.thread_id
    LEFT JOIN agent_bus_calls c ON c.id=s.created_by_call_id`;
}
