import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ui, type Item } from "@canopy/contracts";
import {
  clipOutputTail,
  DEFAULT_BUS_LIMITS,
  ProcessWatchdogNoteSchema,
  watchdogNoteText,
  watchdogTitle,
  type ProcessWatchdogNote,
} from "@canopy/domain";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { lockedOwnerModule, ownerModule } from "./module-access.ts";
import type { TurnRow } from "./rows.ts";
import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { insertTurn } from "./turn-record.ts";
import { DISPATCHED, steerTarget } from "./turn-select.ts";

/**
 * Delivery of process watchdog wake-up notes (like pr-check-notes.ts and background-tasks.ts):
 * waiting notes of a thread merge into one platform note, steered into the running turn
 * (turn_steers with background_note = true) or queued as a turn (trigger = 'background_task',
 * input.sourceKind = 'watchdog', input.watchdogs = [...]).
 */

export interface WatchdogNoteDelivery {
  readonly turn?: TurnRow;
  readonly steerId?: string;
  readonly cancelled: number;
}

export interface ProcessWatchdogRow {
  readonly id: string;
  readonly owner_user_id: string;
  readonly thread_id: string;
  readonly call_id: string | null;
  readonly target_kind: "task" | "command" | "pid";
  readonly target_task_id: string | null;
  readonly command: string;
  readonly pid: number | null;
  readonly process_identity: string | null;
  readonly label: string;
  readonly prompt: string;
  readonly trigger_on: readonly string[];
  readonly pattern: string | null;
  readonly match_mode: "substring" | "regex";
  readonly debounce_ms: number;
  readonly max_triggers: number;
  readonly cooldown_seconds: number;
  readonly include_stderr: boolean;
  readonly trigger_count: number;
  readonly hops: number;
  readonly status: "active" | "ended" | "cancelled" | "failed";
  readonly end_reason: string | null;
  readonly exit_code: number | null;
  readonly last_matched_line: string;
  readonly output_tail: string;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly expires_at: Date;
  readonly last_triggered_at: Date | null;
  readonly ended_at: Date | null;
}

interface NoteRow {
  id: string;
  body: string;
  wake: boolean | number;
  hops: number;
  turn_id: string | null;
}

const decodeNote = Schema.decodeUnknownSync(Schema.fromJsonString(ProcessWatchdogNoteSchema));
const decodeTriggers = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export function toUiWatchdogNote(note: ProcessWatchdogNote): ui.ProcessWatchdogNote {
  return create(ui.ProcessWatchdogNoteSchema, {
    watchdogId: note.watchdogId,
    label: note.label,
    targetKind: note.targetKind,
    targetTaskId: note.targetTaskId ?? "",
    command: note.command ?? "",
    pid: note.pid ?? 0,
    event: note.event,
    reason: note.reason ?? "",
    watching: note.watching,
    ...(note.exitCode !== undefined && { exitCode: note.exitCode }),
    matchedLine: note.matchedLine ?? "",
    outputTail: note.outputTail ?? "",
    triggerCount: note.triggerCount,
    maxTriggers: note.maxTriggers,
    prompt: note.prompt ?? "",
  });
}

export function toUiWatchdog(row: ProcessWatchdogRow): ui.ProcessWatchdog {
  return create(ui.ProcessWatchdogSchema, {
    id: row.id,
    threadId: row.thread_id,
    targetKind: row.target_kind,
    targetTaskId: row.target_task_id ?? "",
    command: row.command,
    pid: row.pid ?? 0,
    label: row.label,
    prompt: row.prompt,
    triggerOn: [...row.trigger_on],
    pattern: row.pattern ?? "",
    matchMode: row.match_mode,
    debounceMs: row.debounce_ms,
    maxTriggers: row.max_triggers,
    cooldownSeconds: row.cooldown_seconds,
    triggerCount: row.trigger_count,
    status: row.status,
    endReason: row.end_reason ?? "",
    ...(row.exit_code !== null && { exitCode: row.exit_code }),
    lastMatchedLine: row.last_matched_line,
    outputTail: row.output_tail,
    createdAt: timestampFromDate(row.created_at),
    updatedAt: timestampFromDate(row.updated_at),
    expiresAt: timestampFromDate(row.expires_at),
    ...(row.last_triggered_at && { lastTriggeredAt: timestampFromDate(row.last_triggered_at) }),
    ...(row.ended_at && { endedAt: timestampFromDate(row.ended_at) }),
  });
}

export const deliverWatchdogNotes = (sql: SqlClient.SqlClient, owner: string, threadId: string) =>
  !isSqlite(sql)
    ? Effect.succeed({ cancelled: 0 } satisfies WatchdogNoteDelivery)
    : sql.withTransaction(
        Effect.gen(function* () {
          if (
            !(yield* sql`SELECT 1 FROM process_watchdog_notes WHERE thread_id = ${threadId} AND status = 'waiting' LIMIT 1`)
              .length ||
            !(yield* lockedOwnerModule(sql, owner, "threads"))
          )
            return { cancelled: 0 } satisfies WatchdogNoteDelivery;

          const thread = (yield* sql<{ closed: boolean | number; sandbox: boolean | number }>`
        SELECT (archived_at IS NOT NULL OR deleted_at IS NOT NULL) AS closed,
               (settings->>'sandboxProfile' IS NOT NULL) AS sandbox
          FROM threads WHERE id = ${threadId} AND owner_user_id = ${owner} ${rowLock(sql)}`)[0];

          if (!thread) return { cancelled: 0 } satisfies WatchdogNoteDelivery;

          const notes = yield* sql<NoteRow>`
        SELECT id, CAST(body AS TEXT) AS body, wake, hops, turn_id FROM process_watchdog_notes
         WHERE thread_id = ${threadId} AND status = 'waiting'
         ORDER BY created_at, id
           ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`;

          if (notes.length === 0) return { cancelled: 0 } satisfies WatchdogNoteDelivery;

          if (thread.closed) {
            yield* sql`UPDATE process_watchdog_notes SET status = 'cancelled', reason = 'the thread is archived or deleted', updated_at = ${databaseNow(sql)}
                    WHERE id IN (${uuidSet(
                      sql,
                      notes.map((n) => n.id),
                    )})`;

            return { cancelled: notes.length } satisfies WatchdogNoteDelivery;
          }

          const running = yield* steerTarget(sql, threadId);
          const ready = notes.filter((note) => (running ? note.turn_id !== running.id : Boolean(note.wake)));

          if (ready.length === 0 || running?.status === "queued")
            return { cancelled: 0 } satisfies WatchdogNoteDelivery;

          const bodies = ready.map((note) => decodeNote(note.body));
          const note = watchdogNoteText(bodies);
          const input = JSON.stringify({ text: note, note, message: "", sourceKind: "watchdog", watchdogs: bodies });
          const ids = ready.map((n) => n.id);
          const hops = Math.max(...ready.map((n) => n.hops));

          if (running && !thread.sandbox) {
            const steerId = Bun.randomUUIDv7();
            yield* sql`
          INSERT INTO turn_steers (id, thread_id, turn_id, input, hops, background_note)
          VALUES (${steerId}, ${threadId}, ${running.id}, ${input}, ${hops}, true)`;
            yield* sql`
          UPDATE process_watchdog_notes SET status = 'steering', steer_id = ${steerId}, turn_id = NULL, updated_at = ${databaseNow(sql)}
           WHERE id IN (${uuidSet(sql, ids)})`;

            return { steerId, cancelled: 0 } satisfies WatchdogNoteDelivery;
          }

          const turn = (yield* insertTurn(
            sql,
            sql`
        INSERT INTO turns (id, thread_id, ordinal, trigger, hops, input)
        SELECT ${Bun.randomUUIDv7()}, ${threadId}, coalesce(max(ordinal), 0) + 1, 'background_task', ${hops}, ${input}
          FROM turns WHERE thread_id = ${threadId}`,
          ))[0]!;

          yield* sql`
        UPDATE process_watchdog_notes SET status = 'delivered', turn_id = ${turn.id}, updated_at = ${databaseNow(sql)}
         WHERE id IN (${uuidSet(sql, ids)})`;

          return { turn, cancelled: 0 } satisfies WatchdogNoteDelivery;
        }),
      );

export const pendingWatchdogNoteThreads = (sql: SqlClient.SqlClient, owner: string) =>
  !isSqlite(sql)
    ? Effect.succeed<string[]>([])
    : sql<{ thread_id: string }>`
      SELECT DISTINCT n.thread_id FROM process_watchdog_notes n JOIN threads t ON t.id = n.thread_id
       WHERE t.owner_user_id = ${owner} AND ${ownerModule(sql, owner, "threads")} AND n.status = 'waiting'
         AND (n.wake = 1 OR EXISTS (SELECT 1 FROM turns r WHERE r.thread_id = n.thread_id AND r.status = 'running'))
         AND NOT EXISTS (SELECT 1 FROM turns r WHERE r.id = n.turn_id AND r.thread_id = n.thread_id AND r.status = 'running')
      UNION
      SELECT u.thread_id FROM turns u JOIN threads t ON t.id = u.thread_id
       WHERE t.owner_user_id = ${owner} AND ${ownerModule(sql, owner, "threads")}
         AND u.trigger = 'background_task' AND u.status = 'queued'
         AND u.input->>'sourceKind' = 'watchdog'
         AND t.archived_at IS NULL AND t.deleted_at IS NULL AND NOT ${sql.literal(DISPATCHED)}`.pipe(
        Effect.map((rows) => rows.map((r) => r.thread_id)),
      );

export const closeProcessWatchdogs = (sql: SqlClient.SqlClient, threadIds: readonly string[]) =>
  Effect.gen(function* () {
    if (!isSqlite(sql) || threadIds.length === 0) return;
    yield* sql`UPDATE process_watchdog_notes SET status = 'cancelled', steer_id = NULL, reason = 'thread closed', updated_at = ${databaseNow(sql)}
      WHERE thread_id IN (${uuidSet(sql, threadIds)}) AND status IN ('waiting', 'steering')`;
    yield* sql`UPDATE process_watchdogs SET status = 'ended', end_reason = 'thread_closed', ended_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}
      WHERE thread_id IN (${uuidSet(sql, threadIds)}) AND status = 'active'`;
  });

export const releaseWatchdogNotes = (sql: SqlClient.SqlClient, steerId: string) =>
  !isSqlite(sql)
    ? Effect.succeed(false)
    : sql<{ id: string }>`
    UPDATE process_watchdog_notes SET status = 'waiting', steer_id = NULL, turn_id = s.turn_id,
      updated_at = ${databaseNow(sql)}
     FROM turn_steers s WHERE s.id = ${steerId} AND process_watchdog_notes.steer_id = s.id AND process_watchdog_notes.status = 'steering'
    RETURNING process_watchdog_notes.id`.pipe(Effect.map((rows) => rows.length > 0));

/**
 * Settle active `task` watchdogs in the same transaction as `background_task` item completion.
 * Returns true if at least one active exit watchdog handled the wake-up (suppressing duplicate background_task_notes).
 */
export const settleTaskExitWatchdogs = (sql: SqlClient.SqlClient, threadId: string, itemId: string, item: Item) =>
  Effect.gen(function* () {
    if (!isSqlite(sql) || item.content.case !== "backgroundTask") return false;
    const task = item.content.value;

    const active = yield* sql<{
      id: string;
      label: string;
      command: string;
      prompt: string;
      trigger_on: string;
      trigger_count: number;
      max_triggers: number;
      hops: number;
      output_tail: string;
    }>`
      SELECT id, label, command, prompt, trigger_on, trigger_count, max_triggers, hops, output_tail
        FROM process_watchdogs
       WHERE thread_id = ${threadId} AND target_kind = 'task' AND target_task_id = ${itemId} AND status = 'active'
       ORDER BY created_at ASC`;

    if (active.length === 0) return false;
    const tail = clipOutputTail(task.output || "");
    let handledExit = false;

    for (const row of active) {
      const triggers = decodeTriggers(String(row.trigger_on));
      const watchesExit = triggers.includes("exit");
      const nextCount = watchesExit ? row.trigger_count + 1 : row.trigger_count;
      const effectiveTail = tail || row.output_tail;

      yield* sql`
        UPDATE process_watchdogs
           SET status = 'ended',
               end_reason = ${watchesExit ? "exit" : "process_exited"},
               exit_code = ${task.exitCode ?? null},
               trigger_count = ${nextCount},
               output_tail = ${effectiveTail},
               last_triggered_at = ${watchesExit ? databaseNow(sql) : null},
               ended_at = ${databaseNow(sql)},
               updated_at = ${databaseNow(sql)}
         WHERE id = ${row.id} AND status = 'active'`;

      if (!watchesExit) continue;
      handledExit = true;

      const note: ProcessWatchdogNote = {
        watchdogId: row.id,
        label: watchdogTitle({
          label: row.label,
          command: row.command || task.command,
          targetKind: "task",
          targetTaskId: itemId,
        }),
        targetKind: "task",
        targetTaskId: itemId,
        ...(task.command && { command: task.command }),
        event: "exit",
        ...(task.stopReason && { reason: task.stopReason }),
        watching: false,
        ...(task.exitCode !== undefined && { exitCode: task.exitCode }),
        ...(effectiveTail && { outputTail: effectiveTail }),
        triggerCount: nextCount,
        maxTriggers: row.max_triggers,
        ...(row.prompt && { prompt: row.prompt }),
      };

      const wake = row.hops <= DEFAULT_BUS_LIMITS.maxHops ? 1 : 0;
      const eventId = `task_exit:${row.id}:${itemId}`;
      yield* sql`
        INSERT INTO process_watchdog_notes (id, watchdog_id, thread_id, event_id, body, wake, hops)
        VALUES (${Bun.randomUUIDv7()}, ${row.id}, ${threadId}, ${eventId}, ${JSON.stringify(note)}, ${wake}, ${Math.max(1, row.hops)})
        ON CONFLICT (event_id) DO NOTHING`;
    }

    return handledExit;
  });
