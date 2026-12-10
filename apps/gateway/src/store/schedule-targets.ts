import { DEFAULT_BUS_LIMITS } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { NewSchedule } from "./agent-bus-types.ts";
import { Invalid, NotFound } from "./errors.ts";
import { rowLock } from "./storage-sql.ts";

export function userScheduleProject(
  sql: SqlClient.SqlClient,
  user: string,
  schedule: NewSchedule,
  requireActiveProject: boolean,
) {
  const project = schedule.newThread
    ? sql`p.id=${schedule.newThread.projectId}`
    : sql`p.id=(SELECT project_id FROM threads WHERE id=${schedule.threadId} AND owner_user_id=${user} AND archived_at IS NULL AND deleted_at IS NULL)`;

  return sql<{
    id: string;
  }>`SELECT p.id FROM projects p WHERE p.owner_user_id=${user} AND ${project} ${requireActiveProject ? sql`AND p.archived_at IS NULL` : sql``} ${rowLock(sql, sql`FOR SHARE OF p`)}`.pipe(
    Effect.flatMap((rows) =>
      rows[0] ? Effect.succeed(rows[0].id) : Effect.fail(new NotFound("schedule target not found")),
    ),
  );
}

/** The caller and target aliases are c and t. The caller can manage its own and its descendants' schedules. */
function agentScheduleTarget(sql: SqlClient.SqlClient) {
  return sql`c.owner_user_id=t.owner_user_id AND c.memory_audience=t.memory_audience
    AND (c.id=t.id OR c.id=t.parent_thread_id OR c.id=t.root_thread_id)`;
}

export function agentScheduleProject(sql: SqlClient.SqlClient, caller: string, target: string) {
  return Effect.gen(function* () {
    const [thread] = yield* sql<{
      project_id: string;
    }>`SELECT t.project_id FROM threads t JOIN threads c ON c.id=${caller}
      WHERE t.id=${target} AND ${agentScheduleTarget(sql)} AND t.archived_at IS NULL AND t.deleted_at IS NULL ${rowLock(sql, sql`FOR UPDATE OF t`)}`;

    if (!thread) return yield* Effect.fail(new NotFound("schedule target not found"));

    const [counts] = yield* sql<{
      n: number;
    }>`SELECT CAST(count(*) AS INTEGER) AS n FROM schedules WHERE thread_id=${target} AND status IN ('active','paused')`;

    if (counts!.n >= DEFAULT_BUS_LIMITS.maxSchedulesPerThread)
      return yield* Effect.fail(
        new Invalid(`schedule limit (${DEFAULT_BUS_LIMITS.maxSchedulesPerThread}) reached for this thread`),
      );

    return thread.project_id;
  });
}

export function cancelTarget(sql: SqlClient.SqlClient, caller: string) {
  return sql`EXISTS (SELECT 1 FROM threads t JOIN threads c ON c.id=${caller}
    WHERE t.id=schedules.thread_id AND ${agentScheduleTarget(sql)})`;
}
