import { arrayValues, readStrings, isSqlite } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { requireOwnerBotTurn } from "../bots/owner-turn.ts";
import { requireMessagingTurn } from "./messaging-turn.ts";
import type { BotTurn } from "../bots/types.ts";
import { activeBotRoutes, listMessagingDestinations, postRevision } from "./messaging-destinations.ts";
import { NotFound } from "../store/store.ts";
import { messengerLabel, type MessengerProvider } from "./provider.ts";
import type { messengerRoutes } from "./store-routes.ts";
import type { SaveMessengerRoute } from "./types.ts";

export function activeMessengerSubscription(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  accountId: string,
  channel: string,
  provider: "slack" | "telegram",
) {
  return sql<{
    id: string;
    user_ids: string[] | string;
    revision: string;
  }>`SELECT r.id, r.user_ids, CAST(a.revision AS TEXT) AS revision FROM bot_channel_routes r
    JOIN messenger_accounts a ON a.id=r.account_id
    WHERE ${activeBotRoutes(sql, owner, botId)} AND a.id=${accountId}
      AND a.provider=${provider} AND ${channel} IN (${arrayValues(sql, sql`r.channel_ids`)})`.pipe(
    Effect.flatMap(([route]) =>
      route
        ? Effect.succeed({ ...route, user_ids: readStrings(route.user_ids) })
        : Effect.fail(new NotFound(`Choose a channel from your active ${messengerLabel(provider)} subscriptions.`)),
    ),
  );
}

/** Subscription administration is authority from a private owner message, never channel content. */
export function botSubscriptions(sql: SqlClient.SqlClient, routes: ReturnType<typeof messengerRoutes>) {
  const requireOwnerTurn = (owner: string, turn: BotTurn) =>
    requireOwnerBotTurn(sql, owner, turn, "Messenger subscriptions require a private message from your owner");

  return {
    requireOwnerTurn,
    slackHistoryAuthors: (owner: string, turn: BotTurn, accountId: string, channelId: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
          yield* requireMessagingTurn(sql, owner, turn);

          const route = yield* activeMessengerSubscription(sql, owner, turn.bot_id, accountId, channelId, "slack");

          return route.user_ids;
        }),
      ),
    destinations: (owner: string, turn: BotTurn) => listMessagingDestinations(sql, owner, turn),
    postRevision: (owner: string, turn: BotTurn, accountId: string, channel: string, provider: MessengerProvider) =>
      postRevision(sql, owner, turn, accountId, channel, provider),
    saveBotRoute: (owner: string, turn: BotTurn, input: Omit<SaveMessengerRoute, "botId">) =>
      Effect.gen(function* () {
        yield* requireOwnerTurn(owner, turn);
        const own = yield* routes.routes(owner, turn.bot_id);

        const existing = input.id
          ? own.find((r) => r.id === input.id?.toLowerCase())
          : own.find((r) => r.accountId === input.accountId.toLowerCase());

        if (input.id && !existing) return yield* Effect.fail(new NotFound("Messenger subscription not found"));

        return yield* routes.saveRoute(owner, { ...input, botId: turn.bot_id, ...(existing && { id: existing.id }) });
      }),
    stopBotRoute: (owner: string, turn: BotTurn, id: string) =>
      Effect.gen(function* () {
        yield* requireOwnerTurn(owner, turn);
        const own = yield* routes.routes(owner, turn.bot_id);

        if (!own.some((r) => r.id === id.toLowerCase()))
          return yield* Effect.fail(new NotFound("Messenger subscription not found"));
        yield* routes.deleteRoute(owner, id);

        return { stopped: true };
      }),
  };
}
