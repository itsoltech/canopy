import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { requireOwnerBotTurn } from "../bots/owner-turn.ts";
import type { BotTurn } from "../bots/types.ts";
import { ownerModule } from "../store/module-access.ts";
import { NotFound } from "../store/store.ts";
import { linkedMessengerActive } from "./linked-account.ts";
import type { messengerRoutes } from "./store-routes.ts";
import type { SaveMessengerRoute } from "./types.ts";

/** Subscription administration is authority from a private owner message, never channel content. */
export function botSubscriptions(sql: SqlClient.SqlClient, routes: ReturnType<typeof messengerRoutes>) {
  const requireOwnerTurn = (owner: string, turn: BotTurn) =>
    requireOwnerBotTurn(sql, owner, turn, "Messenger subscriptions require a private message from your owner");

  return {
    requireOwnerTurn,
    slackHistoryAuthors: (owner: string, turn: BotTurn, accountId: string, channelId: string) =>
      Effect.gen(function* () {
        yield* requireOwnerTurn(owner, turn);

        const [route] = yield* sql<{ user_ids: string[] }>`SELECT r.user_ids FROM bot_channel_routes r
          JOIN messenger_accounts a ON a.id=r.account_id AND a.owner_user_id=r.owner_user_id
          WHERE r.bot_id=${turn.bot_id}::uuid AND r.owner_user_id=${owner}::uuid AND r.deleted_at IS NULL
            AND a.id=${accountId}::uuid AND a.provider='slack' AND a.enabled AND a.deleted_at IS NULL
            AND ${channelId}=ANY(r.channel_ids) AND ${linkedMessengerActive(sql)} AND ${ownerModule(sql, owner, "bots")}`;

        if (!route) return yield* Effect.fail(new NotFound("Choose a channel from your active Slack subscriptions."));

        return route.user_ids;
      }),
    saveBotRoute: (owner: string, turn: BotTurn, input: Omit<SaveMessengerRoute, "botId">) =>
      Effect.gen(function* () {
        yield* requireOwnerTurn(owner, turn);
        const own = yield* routes.routes(owner, turn.bot_id);

        const existing = input.id
          ? own.find((r) => r.id === input.id)
          : own.find((r) => r.accountId === input.accountId);

        if (input.id && !existing) return yield* Effect.fail(new NotFound("Messenger subscription not found"));

        return yield* routes.saveRoute(owner, { ...input, botId: turn.bot_id, ...(existing && { id: existing.id }) });
      }),
    stopBotRoute: (owner: string, turn: BotTurn, id: string) =>
      Effect.gen(function* () {
        yield* requireOwnerTurn(owner, turn);
        const own = yield* routes.routes(owner, turn.bot_id);

        if (!own.some((r) => r.id === id)) return yield* Effect.fail(new NotFound("Messenger subscription not found"));
        yield* routes.deleteRoute(owner, id);

        return { stopped: true };
      }),
  };
}
