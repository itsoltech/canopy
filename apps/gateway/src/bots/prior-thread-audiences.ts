import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isSqlite } from "./storage.ts";
import type { BotTurn } from "./types.ts";

/**
 * Only the scheduler assigns the wakeup key with the stored positive hop. That receipt survives a
 * harness retry moving the input message. Every ancestor consumes one hop and belongs to the same bot.
 */
function priorWakeupTurns(turn: BotTurn) {
  return SqlClient.SqlClient.use(
    (sql) => sql<{ turn_id: string }>`WITH RECURSIVE lineage(turn_id, source_turn_id, hops) AS (
    SELECT ${isSqlite(sql) ? sql`NULL, ${turn.id}` : sql`CAST(NULL AS uuid), CAST(${turn.id} AS uuid)`}, CAST(${turn.hops} AS INTEGER) + 1
    UNION ALL
    SELECT t.id, c.turn_id, t.hops
    FROM lineage l
    JOIN bot_turns t ON t.id=l.source_turn_id AND t.bot_id=${turn.bot_id} AND t.hops=l.hops-1
    JOIN bot_wakeups w ON w.id=${
      isSqlite(sql)
        ? sql`substr(t.client_request_id,8)`
        : sql`CASE
      WHEN starts_with(t.client_request_id,'wakeup:') AND pg_input_is_valid(substr(t.client_request_id,8),'uuid')
      THEN CAST(substr(t.client_request_id,8) AS uuid) END`
    }
      AND t.client_request_id='wakeup:' || CAST(w.id AS TEXT)
      AND w.bot_id=t.bot_id AND w.hops=t.hops AND w.hops>0 AND w.delivered
    JOIN bot_tool_calls c ON c.id=w.id AND c.tool->>'source'='platform' AND c.tool->>'name'='schedule_wakeup'
    WHERE t.conversation_id IS NULL AND t.routine_id IS NULL AND t.handoff_configuration IS NULL
      AND t.reply_to_bot_id IS NULL AND t.exchange_id IS NULL AND t.remote_recipient_ref IS NULL
  ) SELECT turn_id FROM lineage WHERE turn_id<>${turn.id}`,
  );
}

/**
 * The private turns a parked continuation continues, newest first: each `parked:` request names a parked card of
 * this bot, whose turn asked it. Only private, verified edges are followed.
 */
function parkedOrigins(turn: BotTurn) {
  return SqlClient.SqlClient.use(
    (sql) => sql<BotTurn>`WITH RECURSIVE chain(id, depth) AS (
    SELECT ${isSqlite(sql) ? sql`${turn.id}` : sql`CAST(${turn.id} AS uuid)`}, 0
    UNION ALL
    SELECT a.turn_id, c.depth + 1 FROM chain c
    JOIN bot_turns t ON t.id = c.id
    JOIN bot_approvals a ON t.client_request_id = 'parked:' || a.id AND a.parked AND a.bot_id = ${turn.bot_id}
    JOIN bot_turns src ON src.id = a.turn_id AND src.bot_id = a.bot_id AND src.conversation_id IS NULL
      AND src.routine_id IS NULL AND src.reply_to_bot_id IS NULL
    WHERE c.depth < 16
  ) SELECT t.* FROM chain c JOIN bot_turns t ON t.id = c.id WHERE c.depth > 0 ORDER BY c.depth`,
  );
}

/** Turn-scoped threads an ordinary parked continuation or wakeup can still read. */
export function priorThreadAudiences(turn: BotTurn) {
  return Effect.gen(function* () {
    const origins = turn.client_request_id.startsWith("parked:") ? yield* parkedOrigins(turn) : [];
    const root = origins.at(-1) ?? turn;
    const ancestors = root.client_request_id.startsWith("wakeup:") ? yield* priorWakeupTurns(root) : [];

    return [...origins.map((t) => t.id), ...ancestors.map(({ turn_id }) => turn_id)].map(
      (id) => `turn:${turn.bot_id}:${id}`,
    );
  });
}
