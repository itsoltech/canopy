import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BotTurn } from "../bots/types.ts";
import { NotFound } from "../store/errors.ts";
import { ownerModule } from "../store/module-access.ts";
import { linkedMessengerActive } from "./linked-account.ts";
import { requireMessagingTurn } from "./messaging-turn.ts";
import { messengerLabel, type MessengerProvider } from "./provider.ts";

export function activeBotRoutes(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return sql`r.bot_id=${botId}::uuid AND r.owner_user_id=${owner}::uuid AND a.owner_user_id=r.owner_user_id
    AND r.deleted_at IS NULL AND a.enabled AND a.deleted_at IS NULL
    AND ${linkedMessengerActive(sql)} AND ${ownerModule(sql, owner, "bots")}`;
}

/** DMs use an actual provider conversation in which an enrolled participant contacted this bot. */
function destinations(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return sql`FROM bot_channel_routes r JOIN messenger_accounts a ON a.id=r.account_id
    CROSS JOIN LATERAL (
      SELECT unnest(r.channel_ids) AS channel, false AS direct
      UNION ALL
      SELECT DISTINCT c.channel_id, true FROM bot_channel_conversations c WHERE c.route_id=r.id AND c.direct
        AND r.direct_messages AND EXISTS (
          SELECT 1 FROM bot_channel_messages m WHERE m.conversation_id=c.id AND NOT m.deleted
            AND m.author_id=ANY(r.user_ids) AND (a.provider<>'telegram' OR m.author_id=c.channel_id))
    ) d WHERE ${activeBotRoutes(sql, owner, botId)}`;
}

export function listMessagingDestinations(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
      yield* requireMessagingTurn(sql, owner, turn);

      return yield* sql<{
        account_id: string;
        account: string;
        provider: MessengerProvider;
        channel: string;
        direct: boolean;
      }>`SELECT a.id AS account_id, a.name AS account, a.provider, d.channel, d.direct
          ${destinations(sql, owner, turn.bot_id)} ORDER BY a.name, a.id, d.channel`;
    }),
  );
}

export function postRevision(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: BotTurn,
  accountId: string,
  channel: string,
  provider: MessengerProvider,
) {
  return Effect.gen(function* () {
    yield* requireMessagingTurn(sql, owner, turn);

    const [target] = yield* sql<{ revision: string }>`SELECT a.revision::text ${destinations(sql, owner, turn.bot_id)}
      AND a.id=${accountId}::uuid AND a.provider=${provider} AND d.channel=${channel} LIMIT 1`;

    if (!target)
      return yield* Effect.fail(
        new NotFound(`Choose a destination from your active ${messengerLabel(provider)} subscriptions.`),
      );

    return target.revision;
  });
}
