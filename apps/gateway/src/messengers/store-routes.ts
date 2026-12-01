import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "../store/store.ts";
import { messengerAdapter } from "./adapters.ts";
import { messengerLabel } from "./provider.ts";
import type { MessengerAccounts } from "./store-accounts.ts";
import type { MessengerRoute, RouteRow, SaveMessengerRoute } from "./types.ts";

export const routeView = (row: RouteRow): MessengerRoute => ({
  id: row.id,
  botId: row.bot_id,
  accountId: row.account_id,
  channelIds: row.channel_ids,
  userIds: row.user_ids,
  directMessages: row.direct_messages,
  mentions: row.mentions,
  observe: row.observe,
  channelContext: row.channel_context,
  delivery: row.delivery,
  instructions: row.instructions,
});

/** Called under the exclusive owner admission lock, which also fences messenger ingest and dispatch. */
export function retireBotRoutes(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return sql`WITH retired_routes AS (
    UPDATE bot_channel_routes SET deleted_at = coalesce(deleted_at, now())
      WHERE owner_user_id = ${owner}::uuid AND bot_id = ${botId}::uuid RETURNING id
  ), closed_conversations AS (
    UPDATE bot_channel_conversations SET open_until = least(open_until, now()),
      first_received_at = NULL, last_received_at = NULL
      WHERE route_id IN (SELECT id FROM retired_routes) RETURNING id
  ), discarded_messages AS (
    UPDATE bot_channel_messages SET deleted = true WHERE conversation_id IN (SELECT id FROM closed_conversations)
      AND state IN ('buffered', 'attempted') AND NOT deleted
  ), dropped_inputs AS (
    UPDATE bot_channel_inputs SET status = 'dropped' WHERE conversation_id IN (SELECT id FROM closed_conversations)
      AND status = 'attempted'
  ) UPDATE messenger_outbound SET status = CASE WHEN status = 'pending' THEN 'failed' ELSE 'uncertain' END,
    lease_token = NULL WHERE conversation_id IN (SELECT id FROM closed_conversations) AND status IN ('pending', 'sending')`;
}

export function messengerRoutes(sql: SqlClient.SqlClient, accounts: MessengerAccounts) {
  return {
    routes: (owner: string, botId?: string) =>
      sql<RouteRow>`SELECT r.* FROM bot_channel_routes r JOIN bots b ON b.id=r.bot_id
      WHERE r.owner_user_id=${owner}::uuid AND b.owner_user_id=${owner}::uuid AND r.deleted_at IS NULL AND b.deleted_at IS NULL
        AND (${botId ?? null}::uuid IS NULL OR r.bot_id=${botId ?? null}::uuid) ORDER BY r.id`.pipe(
        Effect.map((rows) => rows.map(routeView)),
      ),
    saveRoute: (owner: string, input: SaveMessengerRoute) =>
      sql.withTransaction(
        Effect.gen(function* () {
          // Match dispatch, finish and delivery: bot before account, including FK checks on a new route.
          const bot = yield* sql`SELECT id FROM bots WHERE id=${input.botId}::uuid AND owner_user_id=${owner}::uuid
        AND deleted_at IS NULL AND archived_at IS NULL AND moved_to IS NULL FOR NO KEY UPDATE`;

          if (!bot.length) return yield* Effect.fail(new NotFound("Bot not found"));
          // Account lock serializes responder overlap checks; bots never carry account credentials.
          const account = yield* accounts.owned(owner, input.accountId);
          yield* sql`SELECT id FROM messenger_accounts WHERE id=${input.accountId}::uuid FOR UPDATE`;
          const adapter = messengerAdapter(account.provider);
          const label = messengerLabel(account.provider);
          const historyOnlyGroups = account.provider === "telegram" && !input.mentions && !input.observe;
          let channelContext = adapter.channelContext && (input.channelContext ?? true);

          if (input.id) {
            const existing = yield* sql<{
              channel_context: boolean;
            }>`SELECT channel_context FROM bot_channel_routes WHERE id=${input.id}::uuid
          AND bot_id=${input.botId}::uuid AND account_id=${input.accountId}::uuid AND owner_user_id=${owner}::uuid AND deleted_at IS NULL`;

            if (!existing[0]) return yield* Effect.fail(new NotFound("Messenger route not found"));
            channelContext = adapter.channelContext && (input.channelContext ?? existing[0].channel_context);
          }

          if (input.channelIds.some((id) => !adapter.channelId.test(id)))
            return yield* Effect.fail(new Invalid(`Use ${label} channel IDs.`));

          if (input.userIds.some((id) => !adapter.userId.test(id)))
            return yield* Effect.fail(new Invalid(`Use ${label} user IDs.`));

          if (
            input.instructions.length > 10_000 ||
            input.channelIds.length > 100 ||
            !input.userIds.length ||
            input.userIds.length > 100 ||
            (!input.channelIds.length && !input.directMessages) ||
            (!input.mentions &&
              !input.observe &&
              !input.directMessages &&
              !((channelContext || historyOnlyGroups) && input.channelIds.length)) ||
            !["reply", "notify"].includes(input.delivery)
          )
            return yield* Effect.fail(new Invalid("Choose channels or direct messages and valid routing settings"));
          const id = input.id ?? Bun.randomUUIDv7();

          const duplicate = yield* sql`SELECT id FROM bot_channel_routes WHERE bot_id=${input.botId}::uuid
        AND account_id=${input.accountId}::uuid AND deleted_at IS NULL AND id<>${id}::uuid`;

          if (duplicate.length)
            return yield* Effect.fail(new Invalid("This bot already has a route for this workspace"));

          if (input.delivery === "reply") {
            const overlap = yield* sql`SELECT r.id FROM bot_channel_routes r JOIN bots b ON b.id=r.bot_id
          WHERE r.account_id=${input.accountId}::uuid AND r.deleted_at IS NULL AND (b.deleted_at IS NULL OR b.moved_to IS NOT NULL)
          AND r.delivery='reply' AND r.id<>${id}::uuid
          AND ((${!historyOnlyGroups} AND (${account.provider !== "telegram"} OR r.mentions OR r.observe)
            AND r.channel_ids && ${input.channelIds}::text[]) OR (r.direct_messages AND ${input.directMessages}))`;

            if (overlap.length)
              return yield* Effect.fail(
                new Invalid("Another bot already replies in these channels or direct messages"),
              );
          }

          const rows =
            yield* sql<RouteRow>`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids,
        direct_messages,mentions,observe,delivery,instructions,channel_context) VALUES(${id}::uuid,${owner}::uuid,${input.botId}::uuid,
        ${input.accountId}::uuid,${[...new Set(input.channelIds)]}::text[],${[...new Set(input.userIds)]}::text[],
        ${input.directMessages},${input.mentions},${input.observe},${input.delivery},${input.instructions},${channelContext})
        ON CONFLICT(id) DO UPDATE SET channel_ids=excluded.channel_ids,user_ids=excluded.user_ids,
          direct_messages=excluded.direct_messages,mentions=excluded.mentions,observe=excluded.observe,
          delivery=excluded.delivery,instructions=excluded.instructions,
          channel_context=excluded.channel_context RETURNING *`;

          yield* sql`UPDATE bot_channel_messages m SET deleted=true FROM bot_channel_conversations c
            WHERE m.conversation_id=c.id AND c.route_id=${id}::uuid AND NOT m.deleted
              AND ((m.state='buffered' AND (NOT (m.author_id=ANY(${input.userIds}::text[])) OR NOT (
                c.channel_id=ANY(${input.channelIds}::text[]) OR (${input.directMessages} AND c.direct))))
                OR (${historyOnlyGroups} AND NOT c.direct AND m.state IN ('buffered','attempted')))`;

          if (historyOnlyGroups)
            yield* sql`UPDATE bot_turns t SET status='interrupted',finished_at=now()
              FROM bot_channel_conversations c WHERE t.conversation_id=c.id AND c.route_id=${id}::uuid
                AND NOT c.direct AND t.status='queued' AND starts_with(t.client_request_id,'messenger:')`;

          return routeView(rows[0]!);
        }),
      ),
    deleteRoute: (owner: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT a.id FROM messenger_accounts a JOIN bot_channel_routes r ON r.account_id=a.id
            WHERE r.id=${id}::uuid AND a.owner_user_id=${owner}::uuid FOR UPDATE OF a`;
          yield* sql`UPDATE bot_channel_routes SET deleted_at=now() WHERE id=${id}::uuid AND owner_user_id=${owner}::uuid`;
        }),
      ),
  };
}
