import { turnRows, rowLock, isSqlite, databaseNow } from "./storage.ts";
import { create } from "@bufbuild/protobuf";
import { CommandSchema, TurnOutcome } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { commandEnqueue } from "../store/outbox.ts";
import type { BotCore } from "./store-queue.ts";
import type { BotTurn } from "./types.ts";
import { routineActivity } from "./routine-activity.ts";
import { uuid } from "./store-views.ts";
import { finishParked } from "./parked.ts";

/** Fence output, retain the visible partial reply and persist cancellation before acknowledging Stop. */
export function interruptBot(
  sql: SqlClient.SqlClient,
  core: BotCore,
  user: string,
  requestedBotId: string,
  expected?: string,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const { id: botId } = yield* core.owned(user, requestedBotId, true);

      const turn =
        (yield* sql<BotTurn>`SELECT *, CAST(slack_context_epoch AS TEXT) AS slack_context_epoch FROM bot_turns
        WHERE bot_id = ${botId} AND handoff_configuration IS NULL AND conversation_id IS NULL
          AND NOT reaction_input AND status IN ('running','waiting','queued') AND (routine_id IS NULL OR status = 'waiting')
        ORDER BY CASE WHEN status IN ('running','waiting') THEN 0 ELSE 1 END, created_at, id LIMIT 1 ${rowLock(sql)}`.pipe(
          turnRows(sql),
        ))[0];

      if (expected && turn?.id !== expected) return undefined;

      if (isSqlite(sql))
        yield* sql`UPDATE finish_checks SET state='cancelled',decision='stopped' WHERE owner_user_id=${user}
          AND kind='bot' AND scope_id=${botId} AND state IN ('queued','checking','reacting')`;

      if (!turn) return undefined;

      const harness = (yield* sql<{ worker_id: string; text: string }>`SELECT worker_id, text
        FROM bot_harness_turns WHERE turn_id = ${turn.id} ${rowLock(sql)}`)[0];

      if (harness) {
        yield* commandEnqueue(sql)({
          workerId: harness.worker_id,
          ttlSeconds: 365 * 86400,
          command: create(CommandSchema, {
            kind: { case: "interruptBotTurn", value: { threadId: botId, turnId: turn.id } },
          }),
        });
        yield* sql`UPDATE bot_harness_turns SET outcome = ${TurnOutcome.INTERRUPTED},
          finished_at = ${databaseNow(sql)}, reason = 'Stopped by you' WHERE turn_id = ${turn.id}`;
      }

      if (turn.routine_id) yield* routineActivity(sql, turn, "interrupted");
      else {
        if (harness?.text)
          yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text)
            VALUES (${uuid()}, ${botId}, ${turn.id}, 'answer', ${botId}, 'user', 'message', ${harness.text})
            ON CONFLICT(turn_id, message_key) DO NOTHING`;
        yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text)
          VALUES (${uuid()}, ${botId}, ${turn.id}, 'stopped', 'self', 'user', 'event', 'Stopped by you')
          ON CONFLICT(turn_id, message_key) DO NOTHING`;
      }

      yield* sql`UPDATE bot_turns SET status = 'interrupted', lease_token = NULL, lease_until = NULL,
        finished_at = ${databaseNow(sql)} WHERE id = ${turn.id}`;
      yield* sql`UPDATE bot_approvals SET status = 'expired', answered_at = ${databaseNow(sql)}
        WHERE turn_id = ${turn.id} AND status = 'pending'`;
      yield* finishParked(sql, turn);
      yield* sql`UPDATE bots SET status_line = '', revision = revision + 1 WHERE id = ${botId}`;

      return { turnId: turn.id, workerId: harness?.worker_id };
    }),
  );
}
