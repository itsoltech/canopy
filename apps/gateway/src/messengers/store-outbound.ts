import { currentRunContext } from "./run-context-grant.ts";
import { uuidSet } from "../store/storage-sql.ts";
import { confirmedPost, arrayValues, rowLock, isSqlite } from "./sql.ts";
import { lockedOwnerModule } from "../store/module-access.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { channelFailure, ownerNoticeLabel, sentReply } from "./store-activity.ts";
import { recordPublishedReply, type PublishedSlackReply } from "./channel-context-events.ts";
import { discordMessageTarget } from "./discord-text.ts";
import { slackTimestamp } from "./slack-events.ts";
import { privateMessengerNotice } from "./store-notify.ts";
import { queuedReplyFiles } from "./store-outbound-files.ts";
import { activeChannelTurn, channelTurnAuthors, currentChannelEpoch } from "./conversation-access.ts";
import type { BotTurn } from "../bots/types.ts";
import { messengerLabel, SKIP_SLACK_REPLY, type MessengerProvider } from "./provider.ts";
import type { MessengerAccounts } from "./store-accounts.ts";
import type { AccountLease, ConversationContext, OutboundMessage, OutboundResult } from "./types.ts";

export function conversationContext(sql: SqlClient.SqlClient, turn: BotTurn) {
  if (!turn.conversation_id) return Effect.succeed(undefined);

  return sql<ConversationContext>`SELECT a.provider,c.id AS "conversationId",r.account_id AS "accountId",
    c.channel_id AS "channelId",c.thread_id AS "threadId",r.instructions,r.delivery FROM bot_channel_conversations c
    JOIN bot_channel_routes r ON r.id=c.route_id JOIN messenger_accounts a ON a.id=r.account_id WHERE c.id=${turn.conversation_id} AND r.bot_id=${turn.bot_id}`.pipe(
    Effect.map((rows) => rows[0]),
  );
}

/** The successful tool result is durable and read under the same turn fence as delivery. */
export function skippedSlackReply(sql: SqlClient.SqlClient, turnId: string) {
  const skipped = isSqlite(sql) ? sql`json_type(result,'$.skipped')='true'` : sql`result @> '{"skipped":true}'::jsonb`;

  return sql<{ skipped: boolean }>`SELECT EXISTS (SELECT 1 FROM bot_tool_calls
    WHERE turn_id=${turnId} AND status='completed' AND tool->>'source'='platform'
      AND tool->>'name'=${SKIP_SLACK_REPLY} AND ${skipped}) AS skipped`.pipe(
    Effect.map(([row]) => Boolean(row!.skipped)),
  );
}

/** Match only an explicit delivery from this turn to the exact destination of its automatic answer. */
function alreadyDelivered(sql: SqlClient.SqlClient, turn: BotTurn, context: ConversationContext, text: string) {
  const target =
    context.provider === "discord"
      ? discordMessageTarget(context)
      : { channel: context.channelId, reply: context.threadId };

  const match =
    context.delivery === "notify"
      ? sql`tool->>'name'='message_user' AND ${isSqlite(sql) ? sql`json_type(result,'$.delivered')='true'` : sql`result @> '{"delivered":true}'`} AND EXISTS (
        SELECT 1 FROM bot_messages m WHERE m.turn_id=bot_tool_calls.turn_id
          AND m.message_key='user:' || CAST(bot_tool_calls.id AS TEXT) AND m.text=${text.trim()})`
      : sql`tool->>'name'=${`post_${context.provider}_message`} AND ${confirmedPost(sql, sql`result`)} AND lower(arguments->>'account_id')=${context.accountId}
        AND arguments->>'channel'=${target.channel} AND coalesce(arguments->>'reply_to','')=${target.reply}
        AND arguments->>'message'=${text}`;

  return sql`SELECT id FROM bot_tool_calls WHERE turn_id=${turn.id} AND status='completed'
    AND tool->>'source'='platform' AND ${match} LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));
}

/** Called inside finish's fenced transaction: the network write happens only after commit. */
export function finishChannelTurn(sql: SqlClient.SqlClient, turn: BotTurn, status: string, text: string) {
  return Effect.gen(function* () {
    if (status === "failed") return yield* channelFailure(sql, turn.id);

    if (status !== "completed") return;
    // A skipped reply suppresses its queued files as well as its text.
    const files = (yield* queuedReplyFiles(sql, turn.id)) && !(yield* skippedSlackReply(sql, turn.id));

    if (!text.trim() && !files) return;
    const context = yield* conversationContext(sql, turn);

    if (!context) return;
    // finish already holds bot -> turn; account comes next, matching revocation and delivery writers.
    yield* sql`SELECT a.id FROM messenger_accounts a WHERE a.id=${context.accountId} ${rowLock(sql)}`;

    if (!(yield* activeChannelTurn(sql, turn.id))) return;

    const route = (yield* sql<Pick<ConversationContext, "delivery">>`SELECT r.delivery FROM bot_channel_conversations c
      JOIN bot_channel_routes r ON r.id=c.route_id WHERE c.id=${context.conversationId}
      AND r.deleted_at IS NULL ${rowLock(sql, sql`FOR SHARE OF r`)}`)[0];

    if (!route) return;
    const delivery = route.delivery;
    const answer = text && (yield* alreadyDelivered(sql, turn, { ...context, delivery }, text)) ? "" : text;

    if (delivery === "reply" && (answer.trim() || files))
      yield* sql`INSERT INTO messenger_outbound(id,account_id,conversation_id,turn_id,channel_id,thread_id,text)
        VALUES(${Bun.randomUUIDv7()},${context.accountId},${context.conversationId},${turn.id},
          ${context.channelId},${context.threadId},${answer}) ON CONFLICT(turn_id) DO NOTHING`;
    else if (delivery === "notify" && answer.trim())
      yield* privateMessengerNotice(
        sql,
        turn.bot_id,
        `messenger-notify:${turn.id}`,
        answer,
        yield* ownerNoticeLabel(sql, turn.id),
      );
  });
}

function deliveryNotice(sql: SqlClient.SqlClient, id: string, refused: boolean) {
  return Effect.gen(function* () {
    const row = (yield* sql<{
      bot_id: string;
      name: string;
      channel_id: string;
      provider: MessengerProvider;
    }>`SELECT r.bot_id,a.name,o.channel_id,a.provider
      FROM messenger_outbound o JOIN messenger_accounts a ON a.id=o.account_id
      JOIN bot_channel_conversations c ON c.id=o.conversation_id JOIN bot_channel_routes r ON r.id=c.route_id
      JOIN bots b ON b.id=r.bot_id WHERE o.id=${id} AND b.deleted_at IS NULL`)[0];

    if (!row) return;

    const text = refused
      ? `The reply was not sent in ${row.name} (${row.channel_id}). Check channel permissions and message limits before trying again.`
      : `Delivery of a reply in ${row.name} (${row.channel_id}) could not be confirmed. Check ${messengerLabel(row.provider)} before resending.`;

    yield* privateMessengerNotice(sql, row.bot_id, `messenger-delivery:${id}`, text);
  });
}

/** Match approved subscription mutations: bot rows in ID order, then account, then outbound rows.
 * Notices only update non-key bot fields, so keep ordinary FK checks compatible. */
function lockDeliveryBots(sql: SqlClient.SqlClient, owner: string, accountId: string, ids: readonly string[]) {
  return sql`SELECT b.id FROM bots b WHERE b.owner_user_id=${owner} AND EXISTS (
    SELECT 1 FROM messenger_outbound o JOIN bot_channel_conversations c ON c.id=o.conversation_id
    JOIN bot_channel_routes r ON r.id=c.route_id
    WHERE r.bot_id=b.id AND o.account_id=${accountId} AND o.id IN (${uuidSet(sql, ids)}))
    ORDER BY b.id ${rowLock(sql, sql`FOR NO KEY UPDATE OF b`)}`;
}

/** The outbox's saved destination must still belong to this turn's active reply route. */
function replyRoute(sql: SqlClient.SqlClient, owner: string, checkEpoch = false) {
  return sql`SELECT r.id FROM bot_channel_conversations c JOIN bot_channel_routes r ON r.id=c.route_id
    JOIN bot_turns t ON t.id=x.turn_id AND t.conversation_id=c.id AND t.bot_id=r.bot_id
    JOIN bots b ON b.id=r.bot_id
    WHERE c.id=x.conversation_id AND c.channel_id=x.channel_id AND c.thread_id=x.thread_id
      AND r.account_id=x.account_id AND r.owner_user_id=${owner} AND b.owner_user_id=${owner}
      AND r.delivery='reply' AND r.deleted_at IS NULL AND b.deleted_at IS NULL
      AND b.archived_at IS NULL AND b.moved_to IS NULL
      ${checkEpoch ? sql`AND ${currentChannelEpoch(sql)} AND ${channelTurnAuthors(sql)}` : sql``}
      AND (c.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)}) OR (r.direct_messages AND c.direct))`;
}

export function messengerOutbound(sql: SqlClient.SqlClient, accounts: MessengerAccounts) {
  return {
    sendClaimed: (owner: string, lease: AccountLease, id: string, now: Date, send: () => Promise<OutboundResult>) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!(yield* lockedOwnerModule(sql, owner, "bots"))) return undefined;
          yield* lockDeliveryBots(sql, owner, lease.accountId, [id]);
          yield* accounts.fenced(owner, lease, now);

          const claimed = sql`x.id=${id} AND x.account_id=${lease.accountId}
            AND x.lease_token=${lease.token} AND x.status='sending'`;

          const rows = yield* sql<{ turn_id: string }>`SELECT x.turn_id FROM messenger_outbound x WHERE ${claimed}
            AND EXISTS (${replyRoute(sql, owner, true)} ${rowLock(sql, sql`FOR SHARE OF r`)}) ${rowLock(sql, sql`FOR UPDATE OF x`)}`;

          if (!rows[0] || !(yield* currentRunContext(sql, rows[0].turn_id))) {
            yield* sql`UPDATE messenger_outbound AS x SET status='failed' WHERE ${claimed}`;

            return undefined;
          }

          // Start the request under admission, then release the locks before awaiting Slack.
          return { completion: send() };
        }),
      ),
    /** Recovers abandoned sends, then claims at most one due message. */
    outbound: (owner: string, lease: AccountLease, now: Date) =>
      Effect.gen(function* () {
        // Polled for every account several times a second: an idle account must not take row locks, which write WAL.
        // A row added after this read is claimed on the next poll.
        if (!(yield* outboundWork(sql, lease, now))) return [];

        return yield* claimOutbound(sql, accounts, owner, lease, now);
      }),
    settleOutbound: (owner: string, lease: AccountLease, id: string, result: OutboundResult, now: Date) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* lockDeliveryBots(sql, owner, lease.accountId, [id]);
          yield* accounts.fenced(owner, lease, now);

          const status = result.refused
            ? "failed"
            : result.sent
              ? "sent"
              : result.uncertain || result.retryAfterMs === undefined
                ? "uncertain"
                : "pending";

          const [settled] = yield* sql<{
            turn_id: string;
            text: string;
          }>`UPDATE messenger_outbound SET status=${status},
          message_id=${status === "sent" ? (result.messageId ?? null) : null},available_at=${new Date(now.getTime() + Math.max(1000, result.retryAfterMs ?? 1000))}
        WHERE id=${id} AND account_id=${lease.accountId} AND lease_token=${lease.token} AND status='sending' RETURNING turn_id,text`;

          if (!settled) return;

          if (status === "sent") {
            yield* sentReply(sql, settled.turn_id, settled.text);

            if (result.messageId && slackTimestamp.test(result.messageId)) {
              const [reply] =
                yield* sql<PublishedSlackReply>`SELECT r.id AS route_id,x.turn_id,x.channel_id,x.thread_id,x.text
                FROM messenger_outbound x JOIN bot_channel_conversations c ON c.id=x.conversation_id
                JOIN bot_channel_routes r ON r.id=c.route_id
                WHERE x.id=${id} AND x.channel_id=${result.channelId ?? ""} AND r.channel_context
                  AND EXISTS (${replyRoute(sql, owner, true)}) AND x.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)})`;

              if (reply) yield* recordPublishedReply(sql, reply, result.messageId);
            }
          } else if (status === "uncertain" || status === "failed") yield* deliveryNotice(sql, id, status === "failed");
        }),
      ),
  };
}

/** Messages to send or to recover from an earlier process, read without locks. */
function outboundWork(sql: SqlClient.SqlClient, lease: AccountLease, now: Date) {
  return sql<{ due: boolean }>`SELECT EXISTS(SELECT 1 FROM messenger_outbound
    WHERE account_id=${lease.accountId} AND ((status='pending' AND available_at<=${now})
      OR (status='sending' AND lease_token IS DISTINCT FROM ${lease.token}))) AS due`.pipe(
    Effect.map((rows) => Boolean(rows[0]?.due)),
  );
}

function claimOutbound(
  sql: SqlClient.SqlClient,
  accounts: MessengerAccounts,
  owner: string,
  lease: AccountLease,
  now: Date,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* lockedOwnerModule(sql, owner, "bots"))) return [];

      // Freeze the recovery set before locking bots: a newly abandoned row belongs to the next poll.
      const candidates = yield* sql<{ id: string }>`SELECT id FROM messenger_outbound
            WHERE account_id=${lease.accountId} AND status='sending'
              AND lease_token IS DISTINCT FROM ${lease.token}`;

      if (candidates.length)
        yield* lockDeliveryBots(
          sql,
          owner,
          lease.accountId,
          candidates.map((row) => row.id),
        );
      yield* accounts.fenced(owner, lease, now);

      // A previous process may have sent a message before dying. Preserve an unknown outcome without replaying it.
      const abandoned = yield* sql<{
        id: string;
      }>`UPDATE messenger_outbound SET status='uncertain' WHERE account_id=${lease.accountId}
        AND id IN (${uuidSet(
          sql,
          candidates.map((row) => row.id),
        )})
        AND status='sending' AND lease_token IS DISTINCT FROM ${lease.token} RETURNING id`;

      for (const row of abandoned) yield* deliveryNotice(sql, row.id, false);

      // Claim one message at a time, right before its send. Recovery marks every row it finds as uncertain,
      // so a row claimed ahead of its turn would be reported as possibly sent after a crash it never reached.
      return yield* sql<OutboundMessage>`UPDATE messenger_outbound AS o SET status='sending',lease_token=${lease.token}
        WHERE o.id IN (SELECT x.id FROM messenger_outbound x
          WHERE x.account_id=${lease.accountId} AND x.status='pending' AND x.available_at<=${now}
          AND EXISTS (${replyRoute(sql, owner)})
          ORDER BY x.available_at,x.id ${rowLock(sql, sql`FOR UPDATE OF x SKIP LOCKED`)} LIMIT 1)
        RETURNING id,account_id AS "accountId",channel_id AS "channelId",thread_id AS "threadId",text`;
    }),
  );
}
