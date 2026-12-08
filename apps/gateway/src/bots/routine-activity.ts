import { databaseNow, uuidSet } from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { botActivityEvent } from "../messengers/bot-activity.ts";
import type { BotTurn } from "./types.ts";

type RoutineTurn = Pick<BotTurn, "id" | "bot_id" | "routine_id" | "routine_title" | "client_request_id">;

type Phase = "started" | "completed" | "failed" | "interrupted";

export function routineActivity(sql: SqlClient.SqlClient, turn: RoutineTurn, phase: Phase) {
  if (!turn.routine_id) return Effect.void;
  const routineId = turn.routine_id;

  return Effect.gen(function* () {
    const [row] = yield* sql<{ kind: string }>`SELECT kind FROM bot_routines WHERE id = ${routineId}`;
    const noun = row?.kind === "trigger" ? "trigger" : "routine";
    const title = turn.routine_title ? ` “${turn.routine_title}”` : "";

    const subject = turn.client_request_id.startsWith(`${noun}:`)
      ? `${noun === "trigger" ? "Trigger" : "Routine"}${title}`
      : `Follow-up for ${noun}${title}`;

    const text = `${subject} ${phase === "interrupted" ? "stopped" : phase}`;

    yield* botActivityEvent(sql, turn.bot_id, turn.id, `routine-${phase}`, text);
  });
}

/** Administrative stops bypass finish(). Only close runs that actually started. */
export function stoppedRoutineActivity(sql: SqlClient.SqlClient, turnIds: string[]) {
  return Effect.gen(function* () {
    if (!turnIds.length) return;

    const turns = yield* sql<RoutineTurn>`SELECT t.id,t.bot_id,t.routine_id,t.routine_title,t.client_request_id
      FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='activity:routine-started'
      WHERE t.id IN (${uuidSet(sql, turnIds)}) AND t.routine_id IS NOT NULL`;

    for (const turn of turns) yield* routineActivity(sql, turn, "interrupted");
  });
}

/** Interrupts a routine's or trigger's queued and running turns and discards their open cards. */
export const stopRoutine = (sql: SqlClient.SqlClient, id: string) =>
  Effect.gen(function* () {
    const stopped = yield* sql<{
      id: string;
    }>`UPDATE bot_turns SET status = 'interrupted', lease_token = NULL, lease_until = NULL, finished_at = ${databaseNow(sql)}
    WHERE routine_id = ${id} AND status IN ('queued','running','waiting') RETURNING id`;

    yield* stoppedRoutineActivity(
      sql,
      stopped.map((turn) => turn.id),
    );

    if (stopped.length) yield* sql`UPDATE bot_routines SET last_outcome = 'Stopped' WHERE id = ${id}`;
    yield* sql`UPDATE bot_approvals SET status = 'discarded', answered_at = ${databaseNow(sql)} WHERE status = 'pending'
    AND turn_id IN (SELECT id FROM bot_turns WHERE routine_id = ${id} AND status = 'interrupted')`;
    // Parked cards of earlier runs would start continuations of a routine that no longer runs.
    yield* sql`UPDATE bot_approvals SET status = 'discarded', answered_at = ${databaseNow(sql)} WHERE parked AND status = 'pending'
    AND turn_id IN (SELECT id FROM bot_turns WHERE routine_id = ${id})`;
  });
