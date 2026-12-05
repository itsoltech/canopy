import { isSqlite, arrayValues } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BotTurn } from "../bots/types.ts";
import { NotFound } from "../store/errors.ts";
import { ownerModule } from "../store/module-access.ts";
import { linkedMessengerActive } from "./linked-account.ts";
import { requireMessagingTurn } from "./messaging-turn.ts";
import { messengerLabel, type MessengerProvider } from "./provider.ts";

export function activeBotRoutes(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return sql`r.bot_id=${botId} AND r.owner_user_id=${owner} AND a.owner_user_id=r.owner_user_id
    AND r.deleted_at IS NULL AND a.enabled AND a.deleted_at IS NULL
    AND ${linkedMessengerActive(sql)} AND ${ownerModule(sql, owner, "bots")}`;
}

/** DMs use an actual provider conversation in which an enrolled participant contacted this bot. */
export function messagingDestinations(sql: SqlClient.SqlClient, owner: string, botId: string) {
  const channels = isSqlite(sql)
    ? sql`json_each(r.channel_ids) AS listed`
    : sql`unnest(r.channel_ids) AS listed(value)`;

  return sql`WITH routes AS MATERIALIZED (
    SELECT r.id,r.channel_ids,r.user_ids,r.direct_messages,a.id AS account_id,a.name AS account,a.provider,a.revision
    FROM bot_channel_routes r JOIN messenger_accounts a ON a.id=r.account_id WHERE ${activeBotRoutes(sql, owner, botId)}
  ), destinations AS (
    SELECT r.id AS route_id, listed.value AS channel, false AS direct FROM routes r CROSS JOIN ${channels}
    UNION ALL SELECT DISTINCT r.id,c.channel_id,true FROM routes r JOIN bot_channel_conversations c ON c.route_id=r.id
      WHERE c.direct AND r.direct_messages AND EXISTS (
        SELECT 1 FROM bot_channel_messages m WHERE m.conversation_id=c.id AND NOT m.deleted
          AND m.author_id IN (${arrayValues(sql, sql`r.user_ids`)}) AND (r.provider<>'telegram' OR m.author_id=c.channel_id))
  )`;
}

export function listMessagingDestinations(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
      yield* requireMessagingTurn(sql, owner, turn);

      return yield* sql<{
        account_id: string;
        account: string;
        provider: MessengerProvider;
        channel: string;
        direct: boolean;
      }>`${messagingDestinations(sql, owner, turn.bot_id)} SELECT r.account_id,r.account,r.provider,d.channel,d.direct
          FROM destinations d JOIN routes r ON r.id=d.route_id ORDER BY r.account,r.account_id,d.channel`.pipe(
        Effect.map((rows) => rows.map((row) => ({ ...row, direct: Boolean(row.direct) }))),
      );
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

    const [target] = yield* sql<{ revision: string }>`${messagingDestinations(sql, owner, turn.bot_id)}
      SELECT CAST(r.revision AS TEXT) AS revision FROM destinations d JOIN routes r ON r.id=d.route_id
      WHERE r.account_id=${accountId} AND r.provider=${provider} AND d.channel=${channel} LIMIT 1`;

    if (!target)
      return yield* Effect.fail(
        new NotFound(`Choose a destination from your active ${messengerLabel(provider)} subscriptions.`),
      );

    return target.revision;
  });
}
