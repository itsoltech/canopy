import { commandToolColumn, insertCommand } from "../store/command-tools.ts";
import { readCommand, type StoredCommand } from "@canopy/db/stored-command";
import { BotHistoryChanged } from "./harness-admission.ts";
import { jsonRows, isSqlite, rowLock, databaseNow, secondsFromNow, uuidSet } from "./storage.ts";
import { accountBotUsage } from "../usage/accounting.ts";
import { fromBinary, toBinary, type JsonValue } from "@bufbuild/protobuf";
import { CommandSchema, ThreadEventSchema, TurnOutcome, type Command, type ThreadEvent } from "@canopy/contracts";
import { Effect, Schema, Stream } from "effect";
import { messengerDispatch } from "../messengers/store-dispatch.ts";
import { classifyFailure } from "@canopy/domain";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { Invalid } from "../store/store.ts";
import type { StoredAttachment } from "../store/attachments.ts";
import type { BotAccess } from "./store-access.ts";
import type { BotTurn } from "./types.ts";
import type { AgentToolCall } from "@canopy/contracts";

/** A worker connected without the capabilities a bot turn needs. */
export const BOT_WORKER_OUTDATED = "BOT_WORKER_OUTDATED";

/** A worker archived or revoked while a bot turn's command waited for it: it can never run or report it. */
export const BOT_WORKER_REMOVED = "BOT_WORKER_REMOVED";

import { storageEvent } from "../store/event-text.ts";
import { withEventQuarantine } from "../store/event-quarantine.ts";
import { storeVoiceTranscript } from "./store-voice.ts";
import { settleChatSteer } from "./store-chat-steer.ts";
import { harnessReplyText, needsHarnessItemReplay, updateHarnessItems } from "./harness-items.ts";

export interface HarnessTurnRow {
  turn_id: string;
  bot_id: string;
  worker_id: string;
  command_id: string;
  text: string;
  outcome: number | null;
  source: number;
  reason: string;
  error_code: string;
  error_class: string;
  items: Record<string, string | null>;
}

const recordCursor = (sql: SqlClient.SqlClient, worker: string, journal: string, bot: string, seq: bigint) =>
  sql`INSERT INTO bot_harness_cursors(worker_id,journal_id,bot_id,last_seq)
    VALUES(${worker},${journal},${bot},${seq}) ON CONFLICT(worker_id,journal_id,bot_id)
    DO UPDATE SET last_seq=excluded.last_seq WHERE bot_harness_cursors.last_seq < excluded.last_seq`;

const interruptPending = (sql: SqlClient.SqlClient, workerId: string, botId: string) =>
  sql<{ payload: Uint8Array }>`SELECT payload FROM worker_commands WHERE worker_id = ${workerId}
    AND kind = 'interruptBotTurn' AND status IN ('pending','delivered') AND expires_at > ${databaseNow(sql)}`.pipe(
    Effect.map((rows) =>
      rows.some((row) => {
        const command = fromBinary(CommandSchema, row.payload);

        return command.kind.case === "interruptBotTurn" && command.kind.value.threadId === botId;
      }),
    ),
  );

const commandFailure = (sql: SqlClient.SqlClient, id: string) =>
  sql<{
    result: JsonValue;
  }>`SELECT c.result FROM bot_harness_turns h JOIN worker_commands c ON c.id = h.command_id WHERE h.turn_id = ${id} AND c.status = 'failed'`
    .pipe(jsonRows(sql, "result"))
    .pipe(Effect.map((r) => r[0]?.result));

/** Only the worker's current registration refuses a bot command, and only one no connection has attempted. */
export const refuseBotCommand = (sql: SqlClient.SqlClient, id: string, workerId: string, epoch: bigint) =>
  sql`UPDATE worker_commands AS c SET status = 'failed', completed_at = ${databaseNow(sql)}, result = ${JSON.stringify({
    errorCode: BOT_WORKER_OUTDATED,
    errorMessage: "Update this worker to run this bot, or pick another worker.",
  })}
    WHERE c.id = ${id} AND c.worker_id = ${workerId} AND c.kind = 'runBotTurn'
      AND c.status = 'pending' AND c.delivered_epoch IS NULL
      AND EXISTS (SELECT 1 FROM worker_connections l WHERE l.worker_id = c.worker_id
        AND l.epoch = CAST(${epoch.toString()} AS BIGINT))`;

/**
 * A bot turn whose worker was archived or revoked: that worker can never run its command or report an outcome. An
 * open command ends with BOT_WORKER_REMOVED; a start the worker already acknowledged ends its harness turn. A
 * terminal outcome already recorded is kept. True when the worker is gone.
 */
export const settleRemovedWorker = (sql: SqlClient.SqlClient, turnId: string, workerId: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const gone = yield* sql`SELECT 1 FROM workers WHERE id = ${workerId}
        AND (archived_at IS NOT NULL OR revoked_at IS NOT NULL)`;

      if (!gone.length) return false;
      yield* sql`UPDATE worker_commands AS c SET status = 'failed', completed_at = ${databaseNow(sql)},
          result = ${JSON.stringify({ errorCode: BOT_WORKER_REMOVED })}
        FROM bot_harness_turns h WHERE h.turn_id = ${turnId} AND h.worker_id = ${workerId}
          AND c.id = h.command_id AND c.worker_id = h.worker_id AND c.status IN ('pending', 'delivered')`;
      yield* sql`UPDATE bot_harness_turns AS h SET outcome = ${TurnOutcome.FAILED}, error_code = ${BOT_WORKER_REMOVED},
          reason = 'The worker was removed before the turn finished.', finished_at = ${databaseNow(sql)}
        FROM worker_commands c WHERE h.turn_id = ${turnId} AND h.worker_id = ${workerId}
          AND h.outcome IS NULL AND c.id = h.command_id AND c.worker_id = h.worker_id AND c.status = 'completed'`;

      return true;
    }),
  );

const steerNotice = Schema.decodeUnknownSync(Schema.Struct({ input_id: Schema.String }));

function settleHarnessNotice(sql: SqlClient.SqlClient, event: ThreadEvent, externalOwner?: string) {
  return Effect.gen(function* () {
    const body = event.body;

    if (body.case !== "notice") return;

    if (body.value.code === "bot_voice_transcript") return yield* storeVoiceTranscript(sql, event);

    if (!["bot_steer_applied", "bot_steer_dropped"].includes(body.value.code)) return;

    // A malformed notice cannot acknowledge the steer.
    const input = yield* Effect.try({
      try: () => steerNotice(JSON.parse(body.value.dataJson)),
      catch: () => undefined,
    }).pipe(Effect.catch(() => Effect.succeed(undefined)));

    if (!input || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.input_id)) return;

    const applied = body.value.code === "bot_steer_applied";

    if (externalOwner) yield* messengerDispatch(sql).settleSteer(externalOwner, input.input_id, applied, event.turnId);
    // A dropped notice doesn't prove the provider missed it. Keep the uncertainty on the queued chat input.
    else if (applied) yield* settleChatSteer(sql, event.threadId, event.turnId, input.input_id, true);
  });
}

function restoreHarnessStart(sql: SqlClient.SqlClient, worker: string, journal: string, event: ThreadEvent) {
  return sql`UPDATE bot_harness_turns SET started_journal_id=${journal}
    WHERE turn_id=${event.turnId} AND started_journal_id IS NULL AND EXISTS (
      SELECT 1 FROM bot_harness_events WHERE event_id=${event.eventId} AND turn_id=${event.turnId}
        AND worker_id=${worker} AND journal_id=${journal} AND journal_seq=${event.journalSeq})`;
}

/** Bot events use the worker journal, with independent storage and owner/worker checks. */
function persistHarnessCommand(
  sql: SqlClient.SqlClient,
  access: BotAccess,
  turn: BotTurn,
  workerId: string,
  command: Command,
  sourceAttachments?: readonly StoredAttachment[],
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* access.fenced(turn);

      const existing = (yield* sql<
        StoredCommand & { worker_id: string }
      >`SELECT c.payload, ${commandToolColumn(sql)} AS tool_payload, c.worker_id FROM bot_harness_turns h JOIN worker_commands c ON c.id = h.command_id WHERE h.turn_id = ${turn.id}`)[0];

      if (existing && existing.worker_id !== workerId.toLowerCase())
        return yield* Effect.fail(new Invalid("worker mismatch"));

      if (existing) return readCommand(existing);

      // Ordinary turns retain their original command ID. Only a provably unsent superseded input gets a new one.
      if (
        command.kind.case === "runBotTurn" &&
        (yield* sql`SELECT 1
        FROM worker_commands WHERE id=${command.commandId} AND status='failed' AND delivered_epoch IS NULL
          AND result->>'errorCode'=${BotHistoryChanged.code}`).length
      )
        command = { ...command, commandId: Bun.randomUUIDv7() };

      const [admitted] = yield* sql<{ id: string }>`SELECT w.id FROM workers w JOIN bots b ON b.id=${turn.bot_id}
        WHERE w.id=${workerId} AND (w.owner_user_id=b.owner_user_id OR w.owner_user_id IS NULL)
          AND w.archived_at IS NULL AND w.revoked_at IS NULL ${rowLock(sql, sql`FOR SHARE OF w`)}`;

      if (!admitted) return yield* Effect.fail(new Invalid("worker not found"));

      if (turn.conversation_id && sourceAttachments !== undefined)
        yield* sql`UPDATE bot_messages SET attachments=${JSON.stringify(sourceAttachments)}
        WHERE turn_id=${turn.id} AND bot_id=${turn.bot_id} AND message_key='input'`;
      yield* insertCommand(
        sql,
        command,
        (bytes) =>
          sql<{
            id: string;
          }>`INSERT INTO worker_commands(id, worker_id, kind, payload, expires_at) VALUES (${command.commandId}, ${admitted.id}, 'runBotTurn', ${bytes}, ${secondsFromNow(sql, 365 * 86400)}) RETURNING id`,
      );
      yield* sql`INSERT INTO bot_harness_turns(turn_id, bot_id, worker_id, command_id) VALUES (${turn.id}, ${turn.bot_id}, ${admitted.id}, ${command.commandId})`;

      return command;
    }),
  );
}

function projectReply(sql: SqlClient.SqlClient, items: HarnessTurnRow["items"], event: ThreadEvent) {
  return Effect.gen(function* () {
    // Older projections concatenated text and did not retain the order or phase of completed items.
    if (needsHarnessItemReplay(items)) {
      const earlier = sql<{ payload: Uint8Array }>`SELECT payload FROM bot_harness_events
        WHERE turn_id=${event.turnId} AND event_id<>${event.eventId} ORDER BY journal_seq`;

      items = {};
      yield* Stream.runForEach(earlier.stream, ({ payload }) =>
        Effect.sync(() => updateHarnessItems(items, fromBinary(ThreadEventSchema, payload))),
      );
    }

    updateHarnessItems(items, event);

    return items;
  });
}

function harnessAssignments(sql: SqlClient.SqlClient, workerId: string, owner: string, turnIds: readonly string[]) {
  return sql<{
    turn_id: string;
    bot_id: string;
    source: "bot" | "room";
  }>`WITH incoming(id) AS (${uuidSet(sql, turnIds)})
      SELECT turn_id, bot_id,'bot' AS source FROM bot_harness_turns WHERE worker_id = ${workerId} AND turn_id IN (SELECT id FROM incoming)
      ${
        isSqlite(sql)
          ? sql`UNION ALL SELECT j.id,j.bot_id,'room' FROM bot_room_harness_runs h JOIN bot_room_jobs j ON j.id=h.job_id
      JOIN bot_rooms r ON r.id=j.room_id WHERE h.worker_id=${workerId} AND r.owner_user_id=${owner} AND h.job_id IN (SELECT id FROM incoming)`
          : sql``
      }`;
}

export function botHarnessStore(sql: SqlClient.SqlClient, access: BotAccess) {
  return {
    abandonHarnessCall: (user: string, workerId: string, call: AgentToolCall) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* access.owned(user, call.botId, true);

          const [turn] = yield* sql<{
            id: string;
          }>`SELECT t.id FROM bot_turns t JOIN bot_harness_turns h ON h.turn_id = t.id
            WHERE t.id = ${call.turnId} AND t.bot_id = ${call.botId}
              AND h.worker_id = ${workerId} ${rowLock(sql, sql`FOR UPDATE OF t`)}`;

          if (!turn) return;
          // A tombstone also fences cancellation that overtakes the first execution.
          yield* sql`INSERT INTO bot_tool_calls(id, turn_id, call_key, tool, arguments, status, result)
            VALUES (${Bun.randomUUIDv7()}, ${turn.id}, ${call.callId}, '{}', '{}',
              'interrupted', '{"error":"This request expired. Do not retry it."}')
            ON CONFLICT (turn_id, call_key) DO UPDATE SET status = 'interrupted',
              result = '{"error":"This request expired. Do not retry it."}'
            WHERE bot_tool_calls.status = 'pending'
              AND NOT EXISTS (SELECT 1 FROM bot_approvals a WHERE a.id=bot_tool_calls.id AND a.parked)`;
          yield* sql`UPDATE bot_approvals SET status = 'expired', answered_at = ${databaseNow(sql)}
            WHERE id IN (SELECT id FROM bot_tool_calls WHERE turn_id = ${call.turnId} AND call_key = ${call.callId})
              AND status = 'pending' AND NOT parked`;
          yield* access.changed(call.botId);
        }),
      ),
    harnessTurn: (id: string) =>
      sql<HarnessTurnRow>`SELECT * FROM bot_harness_turns WHERE turn_id = ${id}`
        .pipe(jsonRows(sql, "items"))
        .pipe(Effect.map((r) => r[0])),
    harnessInterruptPending: (workerId: string, botId: string) => interruptPending(sql, workerId, botId),
    harnessCommand: (
      turn: BotTurn,
      workerId: string,
      command: Command,
      sourceAttachments?: readonly StoredAttachment[],
    ) => persistHarnessCommand(sql, access, turn, workerId, command, sourceAttachments),
    harnessCommandFailure: (id: string) => commandFailure(sql, id),
    harnessDispatchable: (id: string, activeOnly = false) =>
      sql`SELECT h.turn_id FROM bot_harness_turns h JOIN bot_turns t ON t.id = h.turn_id JOIN bots b ON b.id = h.bot_id
        WHERE h.command_id = ${id} AND t.status IN ('queued','running','waiting') AND h.outcome IS NULL
        AND (NOT ${activeOnly} OR (t.status = 'running' AND t.lease_until > ${databaseNow(sql)}))
        AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL AND ${ownerModule(sql, sql`b.owner_user_id`, "bots")}`.pipe(
        Effect.map((rows) => rows.length > 0),
      ),
    assignWorker: (user: string, botId: string, workerId: string) => assignWorker(sql, access, user, botId, workerId),
    harnessCursors: (workerId: string, journalId: string) =>
      sql<{
        bot_id: string;
        last_seq: bigint;
      }>`SELECT bot_id,CAST(last_seq AS TEXT) AS last_seq FROM bot_harness_cursors WHERE worker_id=${workerId} AND journal_id=${journalId}`.pipe(
        Effect.map((rows) => rows.map((r) => ({ threadId: r.bot_id, lastSeq: BigInt(r.last_seq) }))),
      ),
    harnessEventTurns: (worker: string, owner: string, ids: readonly string[]) =>
      harnessAssignments(sql, worker, owner, ids),
    harnessEvent: (workerId: string, journalId: string, event: ThreadEvent) =>
      withEventQuarantine(sql, workerId, journalId, event, (event) =>
        sql.withTransaction(
          Effect.gen(function* () {
            // Recovered transcripts and older workers may still carry provider prose.
            event = storageEvent(event);

            if (event.body.case === "turnFinished" && event.body.value.outcome === TurnOutcome.FAILED) {
              const end = event.body.value;
              event = {
                ...event,
                rawJson: "",
                body: {
                  case: "turnFinished",
                  value: {
                    ...end,
                    errorClass: classifyFailure(end.reason, end.errorClass || end.errorCode),
                    reason: "Bot harness could not finish this turn",
                  },
                },
              };
            }

            const bot = (yield* sql<{
              owner_user_id: string;
            }>`SELECT b.owner_user_id FROM bots b JOIN bot_harness_turns h ON h.bot_id = b.id
            WHERE h.turn_id = ${event.turnId} AND h.bot_id = ${event.threadId}
              AND h.worker_id = ${workerId} ${rowLock(sql, sql`FOR UPDATE OF b`)}`)[0];

            const turn = (yield* sql<{ conversation_id: string | null }>`SELECT conversation_id FROM bot_turns
              WHERE id = ${event.turnId} ${rowLock(sql)}`)[0];

            const row =
              (yield* sql<HarnessTurnRow>`SELECT h.* FROM bot_harness_turns h WHERE h.turn_id = ${event.turnId} AND h.bot_id = ${event.threadId} AND h.worker_id = ${workerId} ${rowLock(sql)}`.pipe(
                jsonRows(sql, "items"),
              ))[0];

            if (!row) return false;

            yield* accountBotUsage(sql, row.bot_id, event);
            yield* recordCursor(sql, row.worker_id, journalId, row.bot_id, event.journalSeq);

            // The durable watermark acknowledges terminal replay without recreating pruned raw events.
            if (row.outcome !== null) return true;

            const saved =
              yield* sql`INSERT INTO bot_harness_events(event_id, turn_id, worker_id, journal_id, journal_seq, payload) VALUES (${event.eventId.toLowerCase()}, ${row.turn_id}, ${row.worker_id}, ${journalId}, ${event.journalSeq}, ${toBinary(ThreadEventSchema, event)}) ON CONFLICT DO NOTHING RETURNING event_id`;

            const body = event.body;

            if (!saved.length) {
              // A prior gateway may have committed the start without projecting it before an upgrade.
              if (body.case === "turnStarted" && journalId) yield* restoreHarnessStart(sql, workerId, journalId, event);

              return true;
            }

            yield* settleHarnessNotice(sql, event, turn?.conversation_id ? bot?.owner_user_id : undefined);

            const items = yield* projectReply(sql, row.items, event);
            const text = harnessReplyText(items);
            const end = body.case === "turnFinished" ? body.value : undefined;

            if (end)
              yield* sql`UPDATE bot_approvals SET status = 'expired', answered_at = ${databaseNow(sql)}
              WHERE turn_id = ${row.turn_id} AND status = 'pending' AND NOT parked`;
            yield* sql`UPDATE bot_harness_turns SET items = ${JSON.stringify(items)}, text = ${text},
              started_journal_id = coalesce(${body.case === "turnStarted" ? journalId || null : null}, started_journal_id),
              outcome = ${end?.outcome ?? row.outcome}, finished_at=CASE WHEN ${!!end} THEN ${databaseNow(sql)} ELSE finished_at END,
              source = ${end?.source ?? row.source}, reason = ${end?.reason ?? row.reason}, error_code = ${end?.errorCode ?? row.error_code},
              error_class = ${end?.errorClass ?? row.error_class} WHERE turn_id = ${row.turn_id}`;
            yield* access.changed(row.bot_id);

            return true;
          }),
        ),
      ),
    harnessAuthorized: (user: string, workerId: string, botId: string, turnId: string) =>
      sql`SELECT h.turn_id FROM bot_harness_turns h JOIN bots b ON b.id = h.bot_id JOIN bot_turns t ON t.id = h.turn_id
        WHERE h.turn_id = ${turnId} AND h.bot_id = ${botId} AND h.worker_id = ${workerId} AND b.owner_user_id = ${user} AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL AND t.status = 'running' AND h.outcome IS NULL AND ${ownerModule(sql, user, "bots")}`.pipe(
        Effect.map((r) => r.length > 0),
      ),
  };
}

function assignWorker(sql: SqlClient.SqlClient, access: BotAccess, user: string, botId: string, workerId: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* access.owned(user, botId, true);

      const [worker] = yield* sql<{
        id: string;
      }>`SELECT id FROM workers WHERE id = ${workerId} AND (owner_user_id = ${user} OR owner_user_id IS NULL) AND revoked_at IS NULL AND archived_at IS NULL`;

      if (!worker) return yield* Effect.fail(new Invalid("worker not found"));
      yield* sql`UPDATE bots SET configuration = ${isSqlite(sql) ? sql`json_set(configuration,'$.workerId',${worker.id})` : sql`jsonb_set(configuration,'{workerId}',to_jsonb(CAST(${worker.id} AS TEXT)))`}, revision = revision + 1 WHERE id = ${botId} AND coalesce(configuration ->> 'workerId', '') = ''`;
    }),
  );
}
