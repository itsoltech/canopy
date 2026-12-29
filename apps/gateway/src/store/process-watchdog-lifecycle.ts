import { clipLine, clipOutputTail, DEFAULT_BUS_LIMITS, watchdogTitle, type ProcessWatchdogNote } from "@canopy/domain";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { ProcessWatchdogRow } from "./process-watchdog-notes.ts";
import { databaseNow, isSqlite, uuidSet } from "./storage-sql.ts";
import type { WatchdogTriggerRecord } from "./process-watchdogs.ts";

export interface RawWatchdogRow {
  id: string;
  owner_user_id: string;
  thread_id: string;
  call_id: string | null;
  target_kind: "task" | "command" | "pid";
  target_task_id: string | null;
  command: string;
  pid: number | null;
  process_identity: string | null;
  label: string;
  prompt: string;
  trigger_on: string;
  pattern: string | null;
  match_mode: "substring" | "regex";
  debounce_ms: number;
  max_triggers: number;
  cooldown_seconds: number;
  include_stderr: number | boolean;
  trigger_count: number;
  hops: number;
  status: "active" | "ended" | "cancelled" | "failed";
  end_reason: string | null;
  exit_code: number | null;
  last_matched_line: string;
  output_tail: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
  last_triggered_at: string | null;
  ended_at: string | null;
}

const decodeTriggerOn = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export function parseWatchdogRow(row: RawWatchdogRow): ProcessWatchdogRow {
  return {
    ...row,
    trigger_on: decodeTriggerOn(String(row.trigger_on)),
    include_stderr: Boolean(row.include_stderr),
    created_at: new Date(row.created_at),
    updated_at: new Date(row.updated_at),
    expires_at: new Date(row.expires_at),
    last_triggered_at: row.last_triggered_at ? new Date(row.last_triggered_at) : null,
    ended_at: row.ended_at ? new Date(row.ended_at) : null,
  };
}

export function buildWatchdogNote(
  row: ProcessWatchdogRow,
  input: WatchdogTriggerRecord,
  triggerCount: number,
  watching: boolean,
): ProcessWatchdogNote {
  return {
    watchdogId: row.id,
    label: watchdogTitle({
      label: row.label,
      command: row.command,
      targetKind: row.target_kind,
      ...(row.target_task_id && { targetTaskId: row.target_task_id }),
      ...(row.pid !== null && { pid: row.pid }),
    }),
    targetKind: row.target_kind,
    ...(row.target_task_id && { targetTaskId: row.target_task_id }),
    ...(row.command && { command: row.command }),
    ...(row.pid !== null && { pid: row.pid }),
    event: input.event,
    ...(input.reason && { reason: input.reason }),
    watching,
    ...(input.exitCode !== undefined && { exitCode: input.exitCode }),
    ...(input.matchedLine && { matchedLine: clipLine(input.matchedLine) }),
    ...(input.outputTail && { outputTail: clipOutputTail(input.outputTail) }),
    triggerCount,
    maxTriggers: row.max_triggers,
    ...(row.prompt && { prompt: row.prompt }),
  };
}

export const expireDueWatchdogs = (sql: SqlClient.SqlClient, owner: string, now = new Date()) =>
  !isSqlite(sql)
    ? Effect.succeed<ProcessWatchdogRow[]>([])
    : sql.withTransaction(
        Effect.gen(function* () {
          const due = yield* sql<RawWatchdogRow>`
        SELECT * FROM process_watchdogs
         WHERE owner_user_id = ${owner} AND status = 'active' AND expires_at <= ${now}
         ORDER BY expires_at ASC LIMIT 50`;

          const expired: ProcessWatchdogRow[] = [];

          for (const raw of due) {
            const row = parseWatchdogRow(raw);

            const [updated] = yield* sql<RawWatchdogRow>`
          UPDATE process_watchdogs
             SET status = 'ended', end_reason = 'timeout', ended_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}
           WHERE id = ${row.id} AND status = 'active'
          RETURNING *`;

            if (!updated) continue;
            const parsed = parseWatchdogRow(updated);
            const eventId = `timeout:${row.id}`;

            const noteBody = buildWatchdogNote(
              parsed,
              {
                watchdogId: row.id,
                eventId,
                event: "timeout",
                ...(row.output_tail && { outputTail: row.output_tail }),
                reason: "Watchdog reached its timeout without matching.",
              },
              row.trigger_count,
              false,
            );

            const wake = row.hops <= DEFAULT_BUS_LIMITS.maxHops ? 1 : 0;
            yield* sql`
          INSERT INTO process_watchdog_notes (id, watchdog_id, thread_id, event_id, body, wake, hops)
          VALUES (${Bun.randomUUIDv7()}, ${row.id}, ${row.thread_id}, ${eventId}, ${JSON.stringify(noteBody)}, ${wake}, ${Math.max(1, row.hops)})
          ON CONFLICT (event_id) DO NOTHING`;
            expired.push(parsed);
          }

          return expired;
        }),
      );

export const reconcileWorkerWatchdogs = (
  sql: SqlClient.SqlClient,
  owner: string,
  workerId: string,
  activeWatchdogIds: readonly string[],
) =>
  !isSqlite(sql)
    ? Effect.succeed<ProcessWatchdogRow[]>([])
    : sql.withTransaction(
        Effect.gen(function* () {
          const candidates = yield* sql<RawWatchdogRow>`
        SELECT w.* FROM process_watchdogs w
        JOIN threads t ON t.id = w.thread_id
         WHERE w.owner_user_id = ${owner} AND t.worker_id = ${workerId}
           AND w.status = 'active' AND w.target_kind IN ('command', 'pid')
           ${activeWatchdogIds.length > 0 ? sql`AND w.id NOT IN (${uuidSet(sql, activeWatchdogIds)})` : sql``}`;

          const ended: ProcessWatchdogRow[] = [];

          for (const raw of candidates) {
            const row = parseWatchdogRow(raw);

            const [updated] = yield* sql<RawWatchdogRow>`
          UPDATE process_watchdogs
             SET status = 'ended', end_reason = 'worker_restart', ended_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)}
           WHERE id = ${row.id} AND status = 'active'
          RETURNING *`;

            if (!updated) continue;
            const parsed = parseWatchdogRow(updated);
            const eventId = `worker_restart:${row.id}`;

            const noteBody = buildWatchdogNote(
              parsed,
              {
                watchdogId: row.id,
                eventId,
                event: "worker_restart",
                ...(row.output_tail && { outputTail: row.output_tail }),
                reason: "The worker reconnected without this watchdog process running.",
              },
              row.trigger_count,
              false,
            );

            const wake = row.hops <= DEFAULT_BUS_LIMITS.maxHops ? 1 : 0;
            yield* sql`
          INSERT INTO process_watchdog_notes (id, watchdog_id, thread_id, event_id, body, wake, hops)
          VALUES (${Bun.randomUUIDv7()}, ${row.id}, ${row.thread_id}, ${eventId}, ${JSON.stringify(noteBody)}, ${wake}, ${Math.max(1, row.hops)})
          ON CONFLICT (event_id) DO NOTHING`;
            ended.push(parsed);
          }

          return ended;
        }),
      );
