import { type bots, Provider, TurnEndSource, TurnOutcome, type ThreadEvent } from "@canopy/contracts";
import { Effect, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { botBusy, databaseNow, isSqlite, roomInterruptUnsent } from "./storage.ts";
import type { BotCore } from "./store-queue.ts";
import { botConfiguration } from "./configuration.ts";
import type { BotTurn } from "./types.ts";

// Owner request IDs are arbitrary. Bind this marker to the gateway-generated turn UUID.
export const isVoiceTurn = (turn: Pick<BotTurn, "id" | "client_request_id">) =>
  turn.client_request_id === `voice:${turn.id}`;

export function botVoiceStore(sql: SqlClient.SqlClient, core: BotCore) {
  const voiceConfig = (owner: string, botId: string, lock = false) =>
    Effect.gen(function* () {
      yield* core.requireEnabled(owner);
      const config = botConfiguration(yield* core.active(owner, botId, lock));

      if (config.provider !== Provider.CODEX) return yield* Effect.fail(new Invalid("Voice requires a Codex bot."));

      return config;
    });

  return {
    voiceConfig,
    // A standalone owner invitation is a control message. Commit the deduplication
    // key and take it out of the model queue together, before starting any audio.
    discordInvitation: (owner: string, request: bots.SendBotMessageRequest) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const input = yield* core.submitInput(owner, request.botId, request.text, request.clientRequestId, {
            draftRevision: request.draftRevision,
          });

          if (input.created)
            yield* sql`UPDATE bot_turns SET status='completed', finished_at=${databaseNow(sql)} WHERE id=${input.id}`;

          return input;
        }),
      ),
    discordReply: (owner: string, botId: string, turnId: string, text: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* core.active(owner, botId, true);

          const inserted =
            yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
            SELECT ${Bun.randomUUIDv7()},bot_id,id,'answer',bot_id,'user','message',${text} FROM bot_turns
            WHERE id=${turnId} AND bot_id=${botId} AND status='completed' AND conversation_id IS NULL
            ON CONFLICT(turn_id,message_key) DO NOTHING RETURNING id`;

          if (inserted.length) yield* core.changed(botId);
        }),
      ),
    enqueueVoice: (owner: string, botId: string, workerId: string, turnId: string, signal: AbortSignal) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const config = yield* voiceConfig(owner, botId, true);

          if (config.workerId && config.workerId !== workerId)
            return yield* Effect.fail(new Invalid("The bot’s worker changed. Start the call again."));

          const bot = sql`${botId}`;

          const busy = yield* sql`SELECT 1 WHERE ${botBusy(sql, bot)}
            ${
              isSqlite(sql)
                ? sql`OR ${roomInterruptUnsent(sql, bot)}
              OR EXISTS (SELECT 1 FROM bot_room_jobs WHERE bot_id=${botId} AND status IN ('queued','running'))
              OR EXISTS (SELECT 1 FROM bot_history_resets WHERE bot_id=${botId} AND lease_until>${databaseNow(sql)})`
                : sql``
            }`;

          if (busy.length) return yield* Effect.fail(new Invalid("Wait for the bot to finish before starting a call."));

          // The owner input is also the durable proof used by tools and conversation history.
          const input = yield* core.submitInput(owner, botId, "Voice call", `voice:${turnId}`, { voiceTurnId: turnId });

          if (!input.created || signal.aborted) return yield* Effect.fail(new Invalid("This call has ended."));
        }),
      ),
    // Losing the live stream is terminal, even if the gateway crashed before sending the command.
    finishVoice: (turn: BotTurn) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* core.lease(turn);

          const [job] = yield* sql<{ outcome: number | null; command_id: string }>`SELECT outcome,command_id
            FROM bot_harness_turns WHERE turn_id=${turn.id} AND bot_id=${turn.bot_id}`;

          if (job?.outcome === null) {
            yield* sql`UPDATE bot_harness_turns SET outcome=${TurnOutcome.INTERRUPTED}, source=${TurnEndSource.SYSTEM},
              reason='Voice call ended', finished_at=${databaseNow(sql)} WHERE turn_id=${turn.id} AND outcome IS NULL`;
            yield* sql`UPDATE worker_commands SET status='failed', completed_at=${databaseNow(sql)},
              result='{"errorCode":"TURN_NOT_RUNNING"}' WHERE id=${job.command_id} AND status IN ('pending','delivered')`;
          }

          // Utterances were already committed with their journal events. Never offer text Retry for a call.
          yield* core.finish(turn, job?.outcome === TurnOutcome.COMPLETED ? "completed" : "interrupted", "");
        }),
      ),
  };
}

const transcript = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ role: Schema.Literals(["user", "assistant"]), text: Schema.String })),
);

/** Only the assigned worker's deduplicated journal event can append to a live owner call. */
export function storeVoiceTranscript(sql: SqlClient.SqlClient, event: ThreadEvent) {
  if (event.body.case !== "notice") return Effect.void;
  const entry = transcript(event.body.value.dataJson);

  if (Option.isNone(entry)) return Effect.void;
  const text = entry.value.text.trim();

  if (!text || text.length > 100_000) return Effect.void;
  const user = entry.value.role === "user";

  return sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
    SELECT ${Bun.randomUUIDv7()},t.bot_id,t.id,${`voice:${event.eventId.toLowerCase()}`},
      CASE WHEN ${user} THEN 'user' ELSE CAST(t.bot_id AS TEXT) END,
      CASE WHEN ${user} THEN CAST(t.bot_id AS TEXT) ELSE 'user' END,'message',${text}
    FROM bot_turns t WHERE t.id=${event.turnId} AND t.bot_id=${event.threadId} AND t.status='running'
      AND t.client_request_id='voice:' || t.id AND t.conversation_id IS NULL
    ON CONFLICT(turn_id,message_key) DO NOTHING`.pipe(Effect.asVoid);
}
