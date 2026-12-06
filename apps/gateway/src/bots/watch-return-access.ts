import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { outsideRunGrant } from "../messengers/watch-return-grant.ts";
import { privateBotRun } from "../messengers/private-bot-run.ts";
import { trustedBotRun } from "../messengers/trusted-bot-run.ts";
import { Invalid } from "../store/errors.ts";
import { botMemoryAccess } from "./memory.ts";
import { priorThreadAudiences } from "./prior-thread-audiences.ts";
import { isSqlite, uuidSet } from "./storage.ts";
import { sharedDelegatedThreadIds } from "./store-delegation.ts";
import type { BotTurn, StoredCall } from "./types.ts";

/** In the same transaction that installs the return route, remember whether it used outside permissions.
 * A local send to a thread already shared with the caller keeps its ordinary return route.
 * The call's tool is gateway-owned metadata. Provider arguments cannot set this flag. */
export function bindWatchReturn(sql: SqlClient.SqlClient, turn: BotTurn, call: StoredCall, localThread?: string) {
  return Effect.gen(function* () {
    const [bot] = yield* sql<{ owner_user_id: string; enabled: boolean }>`SELECT owner_user_id,
      ${outsideRunGrant(sql, sql`bots.id`)} AS enabled FROM bots WHERE id=${turn.bot_id}`;

    if (!bot) return yield* Effect.fail(new Invalid("Bot unavailable"));

    // Local watch installation shares the fenced transaction with target audience authorization.
    // Grant changes cannot interleave between that check and this write.
    if (!bot.enabled && localThread) return;

    if (localThread) {
      const relay = turn.reply_to_bot_id || turn.remote_recipient_ref || turn.exchange_id;

      const ordinary =
        turn.conversation_id && !relay
          ? `conversation:${turn.bot_id}:${turn.conversation_id}`
          : `turn:${turn.bot_id}:${turn.id}`;

      const [target] = yield* sql<{ memory_audience: string }>`SELECT memory_audience FROM threads
        WHERE id=${localThread} AND owner_user_id=${bot.owner_user_id}`;

      if (target?.memory_audience === ordinary) return;

      if (
        call.tool.name === "send_message" &&
        ordinary.startsWith("turn:") &&
        target?.memory_audience.startsWith(`turn:${turn.bot_id}:`)
      ) {
        const prior = yield* priorThreadAudiences(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql));

        if (prior.includes(target.memory_audience)) return;
      }

      if (
        call.tool.name === "send_message" &&
        (yield* sharedDelegatedThreadIds(bot.owner_user_id, turn, localThread, true).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        )).length
      )
        return;

      if (turn.routine_id && !relay && !turn.conversation_id) {
        const access = yield* botMemoryAccess(sql, bot.owner_user_id, turn);

        if (
          !access.ownerAccess &&
          access.scopes[0]?.kind === "bot" &&
          target?.memory_audience === (access.trigger ? "" : `routine:${turn.bot_id}:${turn.routine_id}`)
        )
          return;
      }
    }

    const privateOrigin = yield* sql`SELECT id FROM bot_turns t WHERE t.id=${turn.id} AND ${privateBotRun(sql)}`;

    if (privateOrigin.length) return;

    const trusted =
      yield* sql`SELECT id FROM bot_turns t WHERE t.id=${turn.id} AND ${trustedBotRun(sql, undefined, true)}`;

    if (!trusted.length)
      return yield* Effect.fail(
        new Invalid(
          localThread ? "This delegation no longer has a return route." : "Linked thread access is unavailable.",
        ),
      );

    const tool = isSqlite(sql)
      ? sql`json_set(tool,'$.returnAuthority','owner')`
      : sql`tool || '{"returnAuthority":"owner"}'::jsonb`;

    yield* sql`UPDATE bot_tool_calls SET tool=${tool} WHERE id=${call.id} AND turn_id=${turn.id}`;
  });
}

/** Check trusted origins only for the small set of marked calls whose return is being delivered. */
export function watchReturnsAllowed(sql: SqlClient.SqlClient, calls: readonly string[]) {
  return Effect.gen(function* () {
    const marked = yield* sql<{ turn_id: string }>`SELECT DISTINCT turn_id FROM bot_tool_calls
      WHERE id IN (${uuidSet(sql, calls)}) AND tool->>'returnAuthority'='owner'`;

    if (!marked.length) return true;

    const allowed = yield* sql`SELECT t.id FROM bot_turns t WHERE t.id IN (${uuidSet(
      sql,
      marked.map((m) => m.turn_id),
    )})
      AND ${outsideRunGrant(sql, sql`t.bot_id`)} AND ${trustedBotRun(sql)}`;

    return allowed.length === marked.length;
  });
}
