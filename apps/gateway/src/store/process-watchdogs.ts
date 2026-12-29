import {
  clipLine,
  clipOutputTail,
  DEFAULT_BUS_LIMITS,
  WATCHDOG_LIMITS,
  type WatchdogMatchMode,
  type WatchdogNoteEvent,
  type WatchdogTargetKind,
  type WatchdogTriggerEvent,
} from "@canopy/domain";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { queryMethods } from "../diagnostics/query-context.ts";
import { Invalid, NotFound } from "./errors.ts";
import { lockedOwnerModule } from "./module-access.ts";
import {
  buildWatchdogNote,
  expireDueWatchdogs,
  parseWatchdogRow,
  reconcileWorkerWatchdogs,
  type RawWatchdogRow,
} from "./process-watchdog-lifecycle.ts";
import {
  deliverWatchdogNotes,
  pendingWatchdogNoteThreads,
  releaseWatchdogNotes,
  type ProcessWatchdogRow,
  type WatchdogNoteDelivery,
} from "./process-watchdog-notes.ts";
import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";

export interface NewProcessWatchdog {
  readonly id: string;
  readonly ownerUserId: string;
  readonly threadId: string;
  readonly callId?: string;
  readonly targetKind: WatchdogTargetKind;
  readonly targetTaskId?: string;
  readonly command?: string;
  readonly pid?: number;
  readonly processIdentity?: string;
  readonly label?: string;
  readonly prompt?: string;
  readonly triggerOn: readonly WatchdogTriggerEvent[];
  readonly pattern?: string;
  readonly matchMode: WatchdogMatchMode;
  readonly debounceMs: number;
  readonly maxTriggers: number;
  readonly cooldownSeconds: number;
  readonly includeStderr: boolean;
  readonly hops: number;
  readonly expiresAt: Date;
}

export interface WatchdogTriggerRecord {
  readonly watchdogId: string;
  readonly eventId: string;
  readonly event: WatchdogNoteEvent;
  readonly matchedLine?: string;
  readonly outputTail?: string;
  readonly exitCode?: number;
  readonly reason?: string;
  readonly endWatchdog?: boolean;
  readonly endStatus?: "ended" | "failed";
}

type Fx<A> = Effect.Effect<A, SqlError.SqlError | Invalid | NotFound>;

function createWatchdogRow(sql: SqlClient.SqlClient, input: NewProcessWatchdog): Fx<ProcessWatchdogRow> {
  if (!isSqlite(sql)) return Effect.fail(new Invalid("Process watchdogs require SQLite storage."));

  return sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* lockedOwnerModule(sql, input.ownerUserId, "threads")))
        return yield* Effect.fail(new Invalid("Threads are disabled."));

      const thread = (yield* sql<{ closed: number | boolean }>`
        SELECT (archived_at IS NOT NULL OR deleted_at IS NOT NULL) AS closed
          FROM threads WHERE id = ${input.threadId} AND owner_user_id = ${input.ownerUserId} ${rowLock(sql)}`)[0];

      if (!thread) return yield* Effect.fail(new NotFound("Thread not found."));

      if (thread.closed) return yield* Effect.fail(new Invalid("This thread is archived."));

      const countRow = (yield* sql<{ n: number }>`
        SELECT count(*) AS n FROM process_watchdogs
         WHERE thread_id = ${input.threadId} AND status = 'active'`)[0];

      if ((countRow?.n ?? 0) >= WATCHDOG_LIMITS.maxActivePerThread)
        return yield* Effect.fail(
          new Invalid(
            `This thread already has ${WATCHDOG_LIMITS.maxActivePerThread} active watchdogs; cancel one first.`,
          ),
        );

      const [row] = yield* sql<RawWatchdogRow>`
        INSERT INTO process_watchdogs (
          id, owner_user_id, thread_id, call_id, target_kind, target_task_id, command, pid,
          process_identity, label, prompt, trigger_on, pattern, match_mode, debounce_ms,
          max_triggers, cooldown_seconds, include_stderr, hops, expires_at
        ) VALUES (
          ${input.id}, ${input.ownerUserId}, ${input.threadId}, ${input.callId ?? null},
          ${input.targetKind}, ${input.targetTaskId ?? null}, ${input.command ?? ""},
          ${input.pid ?? null}, ${input.processIdentity ?? null}, ${input.label ?? ""},
          ${input.prompt ?? ""}, ${JSON.stringify(input.triggerOn)}, ${input.pattern ?? null},
          ${input.matchMode}, ${input.debounceMs}, ${input.maxTriggers}, ${input.cooldownSeconds},
          ${input.includeStderr ? 1 : 0}, ${input.hops}, ${input.expiresAt}
        )
        RETURNING *`;

      return parseWatchdogRow(row!);
    }),
  );
}

function recordWatchdogTrigger(sql: SqlClient.SqlClient, input: WatchdogTriggerRecord) {
  if (!isSqlite(sql)) return Effect.succeed({ noteQueued: false });

  return sql.withTransaction(
    Effect.gen(function* () {
      const existing = (yield* sql<RawWatchdogRow>`
        SELECT * FROM process_watchdogs WHERE id = ${input.watchdogId} ${rowLock(sql)}`)[0];

      if (!existing || existing.status !== "active") return { noteQueued: false };

      const row = parseWatchdogRow(existing);
      const duplicate = yield* sql`SELECT 1 FROM process_watchdog_notes WHERE event_id = ${input.eventId} LIMIT 1`;

      if (duplicate.length > 0) return { watchdog: row, noteQueued: false };

      const terminal =
        input.endWatchdog === true ||
        ["exit", "timeout", "error", "worker_restart", "worker_shutdown", "worker_update", "worker_lost"].includes(
          input.event,
        );

      const nextCount = row.trigger_count + 1;
      const endsNow = terminal || nextCount >= row.max_triggers;
      const nextStatus = endsNow ? (input.endStatus ?? (input.event === "error" ? "failed" : "ended")) : "active";
      const endReason = endsNow ? (input.reason ?? input.event) : null;
      const matchedLine = input.matchedLine ? clipLine(input.matchedLine) : row.last_matched_line;
      const outputTail = input.outputTail !== undefined ? clipOutputTail(input.outputTail) : row.output_tail;
      const exitCode = input.exitCode !== undefined ? input.exitCode : row.exit_code;

      const [updated] = yield* sql<RawWatchdogRow>`
        UPDATE process_watchdogs
           SET trigger_count = ${nextCount},
               status = ${nextStatus},
               end_reason = ${endReason},
               exit_code = ${exitCode},
               last_matched_line = ${matchedLine},
               output_tail = ${outputTail},
               last_triggered_at = ${databaseNow(sql)},
               ended_at = ${endsNow ? databaseNow(sql) : null},
               updated_at = ${databaseNow(sql)}
         WHERE id = ${row.id} AND status = 'active'
        RETURNING *`;

      if (!updated) return { noteQueued: false };

      const parsed = parseWatchdogRow(updated);
      const noteBody = buildWatchdogNote(parsed, input, nextCount, !endsNow);
      const hops = Math.min(row.hops + nextCount - 1, DEFAULT_BUS_LIMITS.maxHops + 1);
      const wake = hops <= DEFAULT_BUS_LIMITS.maxHops ? 1 : 0;

      yield* sql`
        INSERT INTO process_watchdog_notes (id, watchdog_id, thread_id, event_id, body, wake, hops)
        VALUES (${Bun.randomUUIDv7()}, ${row.id}, ${row.thread_id}, ${input.eventId}, ${JSON.stringify(noteBody)}, ${wake}, ${Math.max(1, row.hops)})`;

      return { watchdog: parsed, noteQueued: true };
    }),
  );
}

function cancelWatchdogRow(
  sql: SqlClient.SqlClient,
  owner: string,
  threadId: string,
  watchdogId: string,
  reason: string,
): Fx<ProcessWatchdogRow> {
  if (!isSqlite(sql)) return Effect.fail(new NotFound(`Watchdog ${watchdogId} not found.`));

  return sql.withTransaction(
    Effect.gen(function* () {
      const existing = (yield* sql<RawWatchdogRow>`
        SELECT * FROM process_watchdogs
         WHERE id = ${watchdogId} AND owner_user_id = ${owner} AND thread_id = ${threadId} ${rowLock(sql)}`)[0];

      if (!existing) return yield* Effect.fail(new NotFound(`Watchdog ${watchdogId} not found.`));

      if (existing.status !== "active") return parseWatchdogRow(existing);

      const [updated] = yield* sql<RawWatchdogRow>`
        UPDATE process_watchdogs
           SET status = 'cancelled', end_reason = ${reason}, ended_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}
         WHERE id = ${watchdogId}
        RETURNING *`;

      return parseWatchdogRow(updated!);
    }),
  );
}

export class ProcessWatchdogStore extends Context.Service<
  ProcessWatchdogStore,
  {
    readonly create: (input: NewProcessWatchdog) => Fx<ProcessWatchdogRow>;
    readonly setStarted: (
      owner: string,
      watchdogId: string,
      started: { readonly pid?: number; readonly processIdentity?: string },
    ) => Fx<ProcessWatchdogRow | undefined>;
    readonly listForThread: (
      owner: string,
      threadId: string,
      status?: "active" | "all",
    ) => Effect.Effect<ProcessWatchdogRow[], SqlError.SqlError>;
    readonly get: (
      owner: string,
      watchdogId: string,
    ) => Effect.Effect<ProcessWatchdogRow | undefined, SqlError.SqlError>;
    readonly activeTaskWatchdogs: (
      threadId: string,
      taskId: string,
    ) => Effect.Effect<ProcessWatchdogRow[], SqlError.SqlError>;
    readonly recordTrigger: (
      input: WatchdogTriggerRecord,
    ) => Effect.Effect<{ readonly watchdog?: ProcessWatchdogRow; readonly noteQueued: boolean }, SqlError.SqlError>;
    readonly updateOutputTail: (
      watchdogId: string,
      outputTail: string,
    ) => Effect.Effect<ProcessWatchdogRow | undefined, SqlError.SqlError>;
    readonly cancel: (owner: string, threadId: string, watchdogId: string, reason?: string) => Fx<ProcessWatchdogRow>;
    readonly failStart: (
      owner: string,
      watchdogId: string,
      reason: string,
    ) => Effect.Effect<ProcessWatchdogRow | undefined, SqlError.SqlError>;
    readonly expireDue: (owner: string, now?: Date) => Effect.Effect<ProcessWatchdogRow[], SqlError.SqlError>;
    readonly reconcileWorker: (
      owner: string,
      workerId: string,
      activeWatchdogIds: readonly string[],
    ) => Effect.Effect<ProcessWatchdogRow[], SqlError.SqlError>;
    readonly deliver: (owner: string, threadId: string) => Effect.Effect<WatchdogNoteDelivery, SqlError.SqlError>;
    readonly pendingThreads: (owner: string) => Effect.Effect<string[], SqlError.SqlError>;
    readonly release: (steerId: string) => Effect.Effect<boolean, SqlError.SqlError>;
  }
>()("canopy/gateway/ProcessWatchdogStore") {
  static readonly layer = Layer.effect(
    ProcessWatchdogStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const store: ProcessWatchdogStore["Service"] = {
        create: (input) => createWatchdogRow(sql, input),

        setStarted: (owner, watchdogId, started) =>
          !isSqlite(sql)
            ? Effect.succeed(undefined)
            : sql<RawWatchdogRow>`
                UPDATE process_watchdogs
                   SET pid = COALESCE(${started.pid ?? null}, pid),
                       process_identity = COALESCE(${started.processIdentity ?? null}, process_identity),
                       updated_at = ${databaseNow(sql)}
                 WHERE id = ${watchdogId} AND owner_user_id = ${owner} AND status = 'active'
                RETURNING *`.pipe(Effect.map((rows) => (rows[0] ? parseWatchdogRow(rows[0]) : undefined))),

        listForThread: (owner, threadId, status = "all") =>
          !isSqlite(sql)
            ? Effect.succeed([])
            : sql<RawWatchdogRow>`
                SELECT * FROM process_watchdogs
                 WHERE owner_user_id = ${owner} AND thread_id = ${threadId}
                   ${status === "active" ? sql`AND status = 'active'` : sql``}
                 ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, created_at DESC
                 LIMIT 30`.pipe(Effect.map((rows) => rows.map(parseWatchdogRow))),

        get: (owner, watchdogId) =>
          !isSqlite(sql)
            ? Effect.succeed(undefined)
            : sql<RawWatchdogRow>`
                SELECT * FROM process_watchdogs WHERE owner_user_id = ${owner} AND id = ${watchdogId} LIMIT 1`.pipe(
                Effect.map((rows) => (rows[0] ? parseWatchdogRow(rows[0]) : undefined)),
              ),

        activeTaskWatchdogs: (threadId, taskId) =>
          !isSqlite(sql)
            ? Effect.succeed([])
            : sql<RawWatchdogRow>`
                SELECT * FROM process_watchdogs
                 WHERE thread_id = ${threadId} AND target_kind = 'task' AND target_task_id = ${taskId} AND status = 'active'
                 ORDER BY created_at ASC`.pipe(Effect.map((rows) => rows.map(parseWatchdogRow))),

        recordTrigger: (input) => recordWatchdogTrigger(sql, input),

        updateOutputTail: (watchdogId, outputTail) =>
          !isSqlite(sql)
            ? Effect.succeed(undefined)
            : sql<RawWatchdogRow>`
                UPDATE process_watchdogs
                   SET output_tail = ${clipOutputTail(outputTail)}, updated_at = ${databaseNow(sql)}
                 WHERE id = ${watchdogId} AND status = 'active'
                RETURNING *`.pipe(Effect.map((rows) => (rows[0] ? parseWatchdogRow(rows[0]) : undefined))),

        cancel: (owner, threadId, watchdogId, reason = "cancelled") =>
          cancelWatchdogRow(sql, owner, threadId, watchdogId, reason),

        failStart: (owner, watchdogId, reason) =>
          !isSqlite(sql)
            ? Effect.succeed(undefined)
            : sql<RawWatchdogRow>`
                UPDATE process_watchdogs
                   SET status = 'failed', end_reason = ${reason.slice(0, 200)}, ended_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}
                 WHERE id = ${watchdogId} AND owner_user_id = ${owner} AND status = 'active'
                RETURNING *`.pipe(Effect.map((rows) => (rows[0] ? parseWatchdogRow(rows[0]) : undefined))),

        expireDue: (owner, now) => expireDueWatchdogs(sql, owner, now),
        reconcileWorker: (owner, workerId, activeIds) => reconcileWorkerWatchdogs(sql, owner, workerId, activeIds),
        deliver: (owner, threadId) => deliverWatchdogNotes(sql, owner, threadId),
        pendingThreads: (owner) => pendingWatchdogNoteThreads(sql, owner),
        release: (steerId) => releaseWatchdogNotes(sql, steerId),
      };

      return ProcessWatchdogStore.of(queryMethods("background.store", store));
    }),
  );
}
