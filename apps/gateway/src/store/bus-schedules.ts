import { userScheduleProject, agentScheduleProject, cancelTarget } from "./schedule-targets.ts";
import { withSqliteContext } from "@canopy/db/sqlite-client";
import { wallTime } from "../sql-values.ts";
import { leaseColumns, scheduleSelect, scheduleRows } from "./schedule-record.ts";
import { insertTurn } from "./turn-record.ts";
import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";
import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { GatewayStore, Invalid, NotFound, type ThreadRow } from "./store.ts";

import {
  ScheduleConflict,
  inputJson,
  type CallSource,
  type FiredSchedule,
  type Fx,
  type NewSchedule,
  type ScheduleRow,
  type TurnInput,
} from "./agent-bus-types.ts";
import { insertCall, thread } from "./agent-bus-queries.ts";
import { lockedOwnerModule, moduleDisabledMessage, ownerModule } from "./module-access.ts";
import { placementAvailable, prepareSchedule, scheduleBusy, scheduledThread } from "./schedule-workspace.ts";

const requireScheduleModule = (sql: SqlClient.SqlClient, owner: string) =>
  lockedOwnerModule(sql, owner, "threads").pipe(
    Effect.flatMap((enabled) => (enabled ? Effect.void : Effect.fail(new Invalid(moduleDisabledMessage("threads"))))),
  );

export interface BusScheduleStore {
  /** An agent's schedule (schedule_wakeup / schedule_recurring), stored with its call. */
  createSchedule(input: { source: CallSource; tool: string; args: unknown; schedule: NewSchedule }): Fx<JsonValue>;
  /** Active and paused schedules of the caller and of the threads it spawned. */
  listSchedules(callerId: string): Fx<ReadonlyArray<ScheduleRow>>;
  cancelSchedule(scheduleId: string, callerId: string): Fx<void>;
  /** Schedules for the UI: of a thread, a project or all of the user's, with project and creator. */
  schedulesFor(input: {
    ownerUserId: string;
    projectId?: string;
    threadId?: string;
    includeFinished: boolean;
  }): Fx<ReadonlyArray<ScheduleRow>>;
  schedule(scheduleId: string): Fx<ScheduleRow>;
  /** A schedule the user creates in the UI: hops 0, may be open-ended. */
  createUserSchedule(input: { userId: string; schedule: NewSchedule }): Fx<ScheduleRow>;
  updateSchedule(input: {
    scheduleId: string;
    expectedVersion: number;
    userId: string;
    schedule: NewSchedule;
    ownerSandboxWrite?: boolean;
  }): Fx<ScheduleRow>;
  /** Pause (no next run), resume (with the next run) or cancel. */
  setScheduleStatus(input: {
    userId: string;
    scheduleId: string;
    expectedVersion: number;
    status: "active" | "paused" | "cancelled";
    nextRunAt?: Date;
  }): Fx<ScheduleRow>;
  /** Leases due schedules for this gateway instance (safe with several instances). */
  claimDueSchedules(
    owner: string,
    now: Date,
    leaseSeconds: number,
    limit?: number,
    ownerUserId?: string,
  ): Fx<ReadonlyArray<ScheduleRow>>;
  /**
   * Records a run: queues the turn (unless skipped), counts it, sets the next run or completes the
   * schedule, releases the lease. A schedule of an archived thread is cancelled instead.
   */
  fireSchedule(input: {
    schedule: ScheduleRow;
    input: TurnInput;
    run: boolean;
    nextRunAt: Date | undefined;
    eligibleWorkerIds: readonly string[];
    now: Date;
    confirmSandboxWorker?: (workerId: string, spec: ui.NewThreadSchedule) => Promise<bigint | undefined>;
    prepareWorkspace?: (
      request: ui.CreateThreadRequest,
      userId: string,
      sourceId: string,
    ) => Promise<ui.CreateThreadRequest>;
  }): Effect.Effect<FiredSchedule, SqlError.SqlError | NotFound | Invalid, GatewayStore>;
}

export const fireSchedule = (sql: SqlClient.SqlClient, args: Parameters<BusScheduleStore["fireSchedule"]>[0]) =>
  Effect.gen(function* () {
    const prepared = yield* prepareSchedule(sql, args);
    const { schedule: claimed, input, run: shouldRun, now } = args;
    let nextRunAt = args.nextRunAt;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const project = (yield* sql<{
          owner_user_id: string;
        }>`SELECT owner_user_id FROM projects WHERE id = ${claimed.project_id}`)[0];

        if (!project || !(yield* lockedOwnerModule(sql, project.owner_user_id, "threads"))) return { threadId: "" };

        // Fence stale leases and already handled occurrences, including ticks racing a pause or restart.
        const schedule = (yield* sql<ScheduleRow>`SELECT ${leaseColumns(sql)} FROM schedules WHERE id = ${claimed.id}
          AND status='active' AND version=${claimed.version} AND lease_owner=${claimed.lease_owner}
          AND lease_until=${claimed.lease_until} AND next_run_at=${claimed.next_run_at} ${rowLock(sql)}`.pipe(
          scheduleRows(sql),
        ))[0];

        if (!schedule) return { threadId: "" };
        const occurrence = schedule.occurrence_at ?? schedule.next_run_at!;
        const spec = schedule.new_thread ? fromJson(ui.NewThreadScheduleSchema, schedule.new_thread) : undefined;
        let run = shouldRun;
        let outcome = run ? "started" : "missed";

        if (schedule.until && now > new Date(schedule.until)) {
          run = false;
          outcome = "expired";
          nextRunAt = undefined;
        }

        if (spec && run && schedule.concurrency === "skip_if_running") {
          const busy = yield* scheduleBusy(sql, schedule.id);

          if (busy.length) {
            run = false;
            outcome = "running";
          }
        }

        if (spec?.parentThreadId && run) {
          const source = (yield* sql<{ sandbox: boolean }>`SELECT settings->>'sandboxProfile' IS NOT NULL AS sandbox
            FROM threads WHERE id=${spec.parentThreadId} AND owner_user_id=${project.owner_user_id} ${rowLock(sql, sql`FOR SHARE`)}`)[0];

          if (source?.sandbox) {
            run = false;
            outcome = "missed";
          }
        }

        const placement =
          spec && run && prepared && (yield* placementAvailable(sql, schedule, prepared, spec.permissionMode)).length
            ? prepared.placement
            : undefined;

        if (spec && run && !placement) {
          // Keep the occurrence key. The lease bounds retry frequency without changing its due time.
          yield* sql`UPDATE schedules SET lease_until = ${new Date(now.getTime() + 4_000)} WHERE id = ${schedule.id}`;

          return { threadId: "" };
        }

        let created: FiredSchedule["created"];
        let owner: ThreadRow | undefined;

        if (spec && run && placement && prepared) {
          created = yield* scheduledThread(sql, schedule, spec, prepared);
          owner = created.thread;
        } else if (!spec) owner = yield* thread(sql, schedule.thread_id!);

        if (owner && (owner.archived_at != null || owner.deleted_at != null)) {
          yield* sql`
              UPDATE schedules SET status = 'cancelled', next_run_at = NULL, lease_owner = NULL, lease_until = NULL, updated_at = ${databaseNow(sql)}
               WHERE id = ${schedule.id}`;

          return { threadId: owner.id };
        }

        if (owner) yield* sql`SELECT id FROM threads WHERE id = ${owner.id} ${rowLock(sql)}`;

        const turn =
          run && owner
            ? yield* insertTurn(
                sql,
                sql`
                INSERT INTO turns (id, thread_id, ordinal, trigger, schedule_id, hops, input)
                SELECT ${Bun.randomUUIDv7()}, ${owner.id}, coalesce(max(ordinal), 0) + 1, 'schedule', ${schedule.id},
                       ${spec ? 0 : schedule.hops}, ${inputJson(input)}
                  FROM turns WHERE thread_id = ${owner.id}`,
              ).pipe(Effect.map((rows) => rows[0]))
            : undefined;

        yield* sql`INSERT INTO schedule_runs (schedule_id, scheduled_for, number, thread_id, turn_id, worker_id, workspace_id, outcome)
            VALUES (${schedule.id}, ${occurrence}, ${turn ? schedule.runs + 1 : 0}, ${turn ? owner!.id : null},
              ${turn?.id ?? null}, ${turn ? owner!.worker_id : null}, ${turn ? owner!.workspace_id : null}, ${outcome})`;
        const runs = schedule.runs + (turn ? 1 : 0);

        const finished =
          nextRunAt === undefined ||
          (schedule.max_runs !== null && runs >= schedule.max_runs) ||
          (schedule.until !== null && nextRunAt.getTime() > new Date(schedule.until).getTime());

        yield* sql`
            UPDATE schedules SET runs = ${runs}, last_turn_id = coalesce(${turn?.id ?? null}, last_turn_id),
                   placement_cursor = coalesce(${placement?.id ?? null}, placement_cursor),
                   next_run_at = ${finished ? null : nextRunAt}, status = ${finished ? "completed" : "active"},
                   lease_owner = NULL, lease_until = NULL, occurrence_at = NULL, updated_at = ${databaseNow(sql)}
             WHERE id = ${schedule.id}`;

        return { threadId: owner?.id ?? "", ...(turn && { turn }), ...(created && { created }) };
      }),
    );
  });

const updateSchedule = (
  sql: SqlClient.SqlClient,
  store: Pick<BusScheduleStore, "schedule">,
  {
    scheduleId,
    expectedVersion,
    userId,
    schedule,
    ownerSandboxWrite,
  }: Parameters<BusScheduleStore["updateSchedule"]>[0],
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* requireScheduleModule(sql, userId);

      const current = (yield* sql<ScheduleRow>`SELECT s.* FROM schedules s JOIN projects p ON p.id = s.project_id
          WHERE s.id = ${scheduleId} AND p.owner_user_id = ${userId} ${rowLock(sql, sql`FOR UPDATE OF s`)}`)[0];

      if (!current) return yield* Effect.fail(new NotFound("schedule not found"));

      if (current.version !== expectedVersion)
        return yield* Effect.fail(
          new ScheduleConflict(
            "The schedule changed meanwhile. Close and reopen the editor to load its latest version.",
          ),
        );

      if (current.status !== "active" && current.status !== "paused")
        return yield* Effect.fail(new ScheduleConflict(`the schedule is already ${current.status}`));

      if (current.target === "thread" && !schedule.newThread && current.thread_id !== schedule.threadId) {
        return yield* Effect.fail(
          new Invalid("choose the original thread; moving to another existing thread is not supported"),
        );
      }

      if (schedule.maxRuns && schedule.maxRuns <= current.runs)
        return yield* Effect.fail(new Invalid("max_runs must exceed runs already completed"));

      if (!current.occurrence_at) {
        const handled =
          yield* sql`SELECT 1 FROM schedule_runs WHERE schedule_id = ${scheduleId} AND scheduled_for = ${schedule.nextRunAt}`;

        if (handled.length)
          return yield* Effect.fail(new Invalid("this occurrence has already been handled; choose a later run time"));
      }

      const projectId = yield* userScheduleProject(sql, userId, schedule, true);

      if (ownerSandboxWrite && !isSqlite(sql))
        yield* sql`SELECT set_config('canopy.sandbox_profile_schedule_write', '1', true)`;

      const update = sql`UPDATE schedules SET thread_id = ${schedule.threadId || null},
          project_id = ${projectId},
          target = ${schedule.newThread ? "new_thread" : "thread"},
          new_thread = ${schedule.newThread ? JSON.stringify(toJson(ui.NewThreadScheduleSchema, schedule.newThread)) : null},
          concurrency = ${schedule.concurrency ?? "skip_if_running"}, name = ${schedule.name ?? ""},
          kind = ${schedule.kind}, prompt = ${schedule.prompt}, run_at = ${schedule.runAt ?? null}, cron = ${schedule.cron ?? null},
          timezone = ${schedule.timezone}, until = ${schedule.until ?? null}, max_runs = ${schedule.maxRuns ?? null},
          next_run_at = ${current.status === "active" ? schedule.nextRunAt : null}, missed_policy = ${schedule.missedPolicy ?? "run_once"},
          last_edited_by_user_id = ${userId}, last_edited_at = ${wallTime(sql)},
          placement_cursor = CASE WHEN project_id = ${projectId} THEN placement_cursor ELSE NULL END,
          lease_owner = NULL, lease_until = NULL, updated_at = ${databaseNow(sql)}
          WHERE id = ${scheduleId}`;

      yield* ownerSandboxWrite && isSqlite(sql)
        ? withSqliteContext(sql, "canopy.sandbox_profile_schedule_write", "1", update)
        : update;

      return yield* store.schedule(scheduleId);
    }),
  );

export function busScheduleStore(sql: SqlClient.SqlClient): BusScheduleStore {
  const store: BusScheduleStore = {
    createSchedule: ({ source, tool, args, schedule }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const caller = yield* thread(sql, source.threadId);
          yield* requireScheduleModule(sql, caller.owner_user_id);
          const projectId = yield* agentScheduleProject(sql, caller.id, schedule.threadId);
          const id = Bun.randomUUIDv7();

          const result = {
            schedule_id: id,
            thread_id: schedule.threadId,
            next_run_at: schedule.nextRunAt.toISOString(),
            ...(schedule.kind === "recurring" && { cron: schedule.cron, timezone: schedule.timezone }),
          };

          yield* insertCall(sql, { source, tool, args, status: "completed", result });
          yield* sql`
                INSERT INTO schedules (id, thread_id, project_id, kind, prompt, run_at, cron, timezone, until, max_runs, next_run_at, created_by_call_id, hops)
                VALUES (${id}, ${schedule.threadId}, ${projectId}, ${schedule.kind}, ${schedule.prompt}, ${schedule.runAt ?? null},
                        ${schedule.cron ?? null}, ${schedule.timezone}, ${schedule.until ?? null}, ${schedule.maxRuns ?? null},
                        ${schedule.nextRunAt}, ${source.callId}, ${schedule.hops})`;

          return result;
        }),
      ),

    listSchedules: (callerId) =>
      sql<ScheduleRow>`
            SELECT s.* FROM schedules s JOIN threads t ON t.id = s.thread_id
              JOIN threads c ON c.id=${callerId} AND (c.memory_audience='' OR c.memory_audience=t.memory_audience)
             WHERE (t.id = c.id OR t.parent_thread_id = c.id) AND s.status IN ('active', 'paused')
             ORDER BY s.next_run_at NULLS LAST`.pipe(scheduleRows(sql)),

    cancelSchedule: (scheduleId, callerId) =>
      sql`
            UPDATE schedules SET status = 'cancelled', next_run_at = NULL, lease_owner = NULL, lease_until = NULL, updated_at = ${databaseNow(sql)}
             WHERE id = ${scheduleId} AND status IN ('active', 'paused')
               AND ${cancelTarget(sql, callerId)} RETURNING id`.pipe(
        Effect.flatMap((rows) => (rows.length ? Effect.void : Effect.fail(new NotFound("schedule not found")))),
      ),

    schedulesFor: ({ ownerUserId, projectId, threadId, includeFinished }) =>
      sql<ScheduleRow>`${scheduleSelect(sql)} WHERE p.owner_user_id=${ownerUserId}
        AND (s.thread_id IS NULL OR t.deleted_at IS NULL)
        ${projectId ? sql`AND s.project_id=${projectId}` : sql``}
        ${threadId ? sql`AND s.thread_id=${threadId}` : sql``}
        ${includeFinished ? sql`` : sql`AND s.status IN ('active','paused')`}
        ORDER BY s.next_run_at NULLS LAST,s.created_at,s.id`.pipe(scheduleRows(sql)),

    schedule: (scheduleId) =>
      sql<ScheduleRow>`${scheduleSelect(sql)} WHERE s.id=${scheduleId}`.pipe(
        scheduleRows(sql),
        Effect.flatMap((rows) => (rows[0] ? Effect.succeed(rows[0]) : Effect.fail(new NotFound("schedule not found")))),
      ),

    createUserSchedule: ({ userId, schedule }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* requireScheduleModule(sql, userId);
          const projectId = yield* userScheduleProject(sql, userId, schedule, !!schedule.newThread);
          const id = Bun.randomUUIDv7();
          yield* sql`
              INSERT INTO schedules (id, thread_id, project_id, target, new_thread, concurrency, name, kind, prompt, run_at, cron, timezone, until, max_runs, next_run_at, missed_policy, created_by_user_id, hops)
              VALUES (${id}, ${schedule.threadId || null},
                      ${projectId},
                      ${schedule.newThread ? "new_thread" : "thread"}, ${schedule.newThread ? JSON.stringify(toJson(ui.NewThreadScheduleSchema, schedule.newThread)) : null},
                      ${schedule.concurrency ?? "skip_if_running"}, ${schedule.name ?? ""}, ${schedule.kind}, ${schedule.prompt}, ${schedule.runAt ?? null},
                      ${schedule.cron ?? null}, ${schedule.timezone}, ${schedule.until ?? null}, ${schedule.maxRuns ?? null},
                      ${schedule.nextRunAt}, ${schedule.missedPolicy ?? "run_once"}, ${userId}, 0)`;

          return yield* store.schedule(id);
        }),
      ),

    updateSchedule: (input) => updateSchedule(sql, store, input),

    setScheduleStatus: ({ userId, scheduleId, expectedVersion, status, nextRunAt }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* requireScheduleModule(sql, userId);
          yield* sql`SELECT id FROM schedules WHERE id = ${scheduleId} ${rowLock(sql)}`;
          const current = yield* store.schedule(scheduleId);

          if (current.owner_user_id !== userId) return yield* Effect.fail(new NotFound("schedule not found"));

          if (current.status === "completed" || current.status === "cancelled") {
            return yield* Effect.fail(new Invalid(`the schedule is already ${current.status}`));
          }

          if (current.version !== expectedVersion)
            return yield* Effect.fail(new ScheduleConflict("the schedule changed meanwhile; try again"));
          yield* sql`
              UPDATE schedules SET status = ${status}, next_run_at = ${status === "active" ? (nextRunAt ?? null) : null},
                     lease_owner = NULL, lease_until = NULL, updated_at = ${databaseNow(sql)}
               WHERE id = ${scheduleId}`;

          return yield* store.schedule(scheduleId);
        }),
      ),

    claimDueSchedules: (owner, now, leaseSeconds, limit = 50, ownerUserId) =>
      Effect.gen(function* () {
        const eligible = sql`FROM schedules s JOIN projects p ON p.id = s.project_id
          WHERE s.status = 'active' AND s.next_run_at <= ${now} AND (s.lease_until IS NULL OR s.lease_until < ${now})
            ${ownerUserId ? sql`AND p.owner_user_id = ${ownerUserId}` : sql``}
            AND ${ownerModule(sql, ownerUserId || sql`p.owner_user_id`, "threads")}`;

        // An empty SQLite poll can finish while another connection holds the writer lock.
        if (isSqlite(sql) && !(yield* sql`SELECT 1 ${eligible} LIMIT 1`).length) return [];

        return yield* sql<ScheduleRow>`
          UPDATE schedules SET lease_owner = ${owner}, lease_until = ${new Date(now.getTime() + leaseSeconds * 1000)},
            occurrence_at = coalesce(occurrence_at, next_run_at)
          WHERE id IN (SELECT s.id ${eligible} ORDER BY s.next_run_at, s.id LIMIT ${Math.max(1, Math.min(50, limit))}
            ${rowLock(sql, sql`FOR UPDATE OF s SKIP LOCKED`)})
          RETURNING ${leaseColumns(sql)}`.pipe(scheduleRows(sql));
      }),

    fireSchedule: (input) => fireSchedule(sql, input),
  };

  return store;
}
