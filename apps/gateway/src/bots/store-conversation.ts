import { create } from "@bufbuild/protobuf";
import { triggerStore } from "./triggers.ts";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { bots, connectors } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ownerNoticeLabel } from "../messengers/store-activity.ts";
import { lockChannelAccount } from "../messengers/conversation-access.ts";
import { requireMessagingTurn } from "../messengers/messaging-turn.ts";
import { conversationActivity } from "./conversation-activity.ts";
import { lockModuleAdmission } from "../store/module-access.ts";
import { Invalid } from "../store/store.ts";
import { botHistory } from "./history.ts";
import { nextHop } from "./policy.ts";
import type { BotTurn, McpConnection, StoredCall } from "./types.ts";
import {
  approvalView,
  botConfiguration,
  botView,
  messageView,
  chatPreview,
  unreadBehindPreview,
  needsUnreadPreview,
  requiredString,
  uuid,
  type ApprovalRow,
  type MessageRow,
} from "./store-views.ts";
import type { BotCore } from "./store-queue.ts";
import { botThreadApprovals } from "./thread-approvals.ts";
import { botViewCursor } from "./view-cursor.ts";

/** Conversations: messages, reads, exchanges and bot-to-bot sends. */
export function botConversation(sql: SqlClient.SqlClient, core: BotCore) {
  const { owned, changed, active, enqueue, routines } = core;

  return {
    markRead: (user: string, id: string, throughSeq: bigint) => markBotRead(sql, core, user, id, throughSeq),
    messageUser: (owner: string, turn: BotTurn, call: StoredCall) => messageUser(sql, core, owner, turn, call),
    conversation: (user: string, id: string, cursor?: string, pageSize = 0, beforeSeq = 0n) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (cursor !== undefined) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
          // Legacy callers may already be inside a writable bot action. UI checkpoints use one MVCC snapshot.
          const bot = yield* owned(user, id, cursor === undefined);

          const checkpoint =
            cursor !== undefined ? yield* botViewCursor(sql, user, `chat:${id}`, cursor, id) : undefined;

          const reset = beforeSeq > 0n && !checkpoint?.selection;
          const before = reset ? 0n : beforeSeq;
          const selection = beforeSeq > 0n ? undefined : checkpoint?.selection;
          const limit = !selection && pageSize ? Math.min(pageSize, 100) : 0;

          const rows =
            yield* sql<MessageRow>`SELECT * FROM (SELECT m.*, t.status AS turn_status, c.result -> 'changes' AS setting_changes
        FROM bot_messages m JOIN bot_turns t ON t.id = m.turn_id LEFT JOIN bot_tool_calls c ON ${selfCall(sql)}
        WHERE m.bot_id = ${id}::uuid AND (m.sender_id='activity' OR ${chatPreview(sql)}) AND (${!selection} OR m.id=ANY(${selection?.ids ?? []}::uuid[])
          OR m.turn_id=ANY(${selection?.turns ?? []}::uuid[]))
          AND (${before === 0n} OR m.seq<${before}) ORDER BY m.seq DESC LIMIT ${limit ? limit + 1 : null}) recent ORDER BY seq`;

          const hasMore = !!limit && rows.length > limit;
          const messages = hasMore ? rows.slice(1) : rows;

          const tail = messages.at(-1);

          const latest =
            selection || before > 0n || (tail?.sender_id === "activity" && !tail.messenger_label)
              ? yield* lastChatMessage(sql, id)
              : tail;

          const unread =
            Number(bot.unread_count) && needsUnreadPreview(latest)
              ? (yield* unreadBehindPreview(sql, user, [id]))[0]
              : undefined;

          const approvals = yield* ownerApprovals(sql, id);

          const activity = yield* conversationActivity(sql, bot);

          const reminders = yield* sql<{
            id: string;
            prompt: string;
            run_at: Date;
          }>`SELECT id, prompt, run_at FROM bot_wakeups WHERE bot_id = ${id}::uuid AND NOT delivered AND NOT cancelled ORDER BY run_at`;

          return create(bots.BotConversationSchema, {
            bot: create(bots.BotSchema, {
              ...botView(bot),
              lastMessage: latest ? messageView(latest) : undefined,
              lastUnreadMessage: unread ? messageView(unread) : undefined,
            }),
            messages: messages.map(messageView),
            approvals: [
              ...approvals.map(ownerApprovalView),
              ...(yield* botThreadApprovals(sql).threadApprovals(user, id)),
            ],
            ...activity,
            revision: BigInt(bot.revision),
            cursor: checkpoint?.cursor ?? "",
            historyBeforeSeq: messages[0]?.seq ?? 0n,
            historyHasMore: hasMore,
            historyReset: reset,
            baseCursor: selection ? (cursor ?? "") : "",
            delta: !!selection,
            removedMessageIds: selection?.ids ?? [],
            routines: yield* routines.routines(user, id),
            triggers: yield* triggerStore(sql, core).triggers(user, id),
            reminders: reminders.map((r) =>
              create(bots.BotReminderSchema, {
                id: r.id,
                prompt: r.prompt,
                runAt: timestampFromDate(new Date(r.run_at)),
              }),
            ),
          });
        }),
      ),
    exchange: (user: string, id: string) =>
      sql<MessageRow>`SELECT m.* FROM bot_messages m JOIN bots b ON b.id = m.bot_id JOIN bot_turns t ON t.id = m.turn_id
      WHERE m.exchange_id = ${id}::uuid AND b.owner_user_id = ${user}::uuid AND b.deleted_at IS NULL AND (t.reply_to_bot_id IS NOT NULL OR t.remote_recipient_ref IS NOT NULL) AND m.message_key IN ('input','answer') ORDER BY m.seq`.pipe(
        Effect.map((r) => r.map(messageView)),
      ),
    history: (turn: BotTurn, currentTurnOnly = false, includeOwnerMessageIds = false, shared?: boolean) =>
      botHistory(sql, turn, currentTurnOnly, includeOwnerMessageIds, shared),
    sendToBot: (user: string, turn: BotTurn, call: StoredCall) =>
      Effect.gen(function* () {
        const target = requiredString(call.arguments, "bot_id", 100);

        if (target === turn.bot_id) return yield* Effect.fail(new Invalid("choose another bot"));
        const hops = nextHop(turn.hops);
        nextHop(hops); // reserve the reply's hop, like notify in the agent bus
        const sender = yield* owned(user, turn.bot_id);
        const recipient = yield* active(user, target);
        yield* enqueue(
          user,
          target,
          `Message from ${botConfiguration(sender).name}: ${requiredString(call.arguments, "text")}`,
          `bot:${call.id}`,
          { hops, sender: turn.bot_id, replyTo: turn.bot_id, exchangeId: call.id, event: true },
        );
        yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text, exchange_id)
        VALUES (${uuid()}::uuid, ${turn.bot_id}::uuid, ${turn.id}::uuid, ${call.id}, ${turn.bot_id}, ${target}, 'event', ${`Messaged ${botConfiguration(recipient).name}`}, ${call.id}::uuid) ON CONFLICT(turn_id, message_key) DO NOTHING`;
        yield* changed(sender.id);

        return { bot_id: target, exchange_id: call.id, status: "queued" };
      }),
  };
}

function messageUser(sql: SqlClient.SqlClient, core: BotCore, owner: string, turn: BotTurn, call: StoredCall) {
  return Effect.gen(function* () {
    const [source] = yield* sql<Pick<BotTurn, "routine_id" | "conversation_id">>`SELECT t.routine_id,t.conversation_id
      FROM bot_turns t JOIN bots b ON b.id=t.bot_id WHERE t.id=${turn.id}::uuid AND t.bot_id=${turn.bot_id}::uuid
        AND b.owner_user_id=${owner}::uuid AND t.status='running' AND t.lease_token=${turn.lease_token}::uuid
        AND t.lease_until>now()`;

    if (source?.conversation_id) {
      yield* lockChannelAccount(sql, source.conversation_id);
      yield* requireMessagingTurn(sql, owner, turn);
    } else if (!source?.routine_id) return yield* Effect.fail(new Invalid("Reply normally to the owner in Canopy."));

    const label = source.conversation_id ? yield* ownerNoticeLabel(sql, turn.id) : null;
    yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text, messenger_label)
      VALUES (${uuid()}::uuid, ${turn.bot_id}::uuid, ${turn.id}::uuid, ${`user:${call.id}`}, ${turn.bot_id}, 'user', 'message', ${requiredString(call.arguments, "text")}, ${label})
      ON CONFLICT(turn_id, message_key) DO NOTHING`;
    yield* core.changed(turn.bot_id);

    return { delivered: true };
  });
}

/**
 * The tool call behind a bot's own message (`self:<call id>`). Matching on `'self:' || c.id::text` cannot use the
 * primary key, so PostgreSQL rescanned every tool call for each message, through a temporary file.
 */
function selfCall(sql: SqlClient.SqlClient) {
  return sql`c.id = CASE WHEN m.message_key ~ '^self:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN substr(m.message_key, 6)::uuid END`;
}

/** Source-labelled conversation messages appear in previews. Operational activity stays in the timeline. */
function lastChatMessage(sql: SqlClient.SqlClient, id: string) {
  return sql<MessageRow>`SELECT m.*, t.status AS turn_status, c.result -> 'changes' AS setting_changes
    FROM bot_messages m JOIN bot_turns t ON t.id = m.turn_id
    LEFT JOIN bot_tool_calls c ON ${selfCall(sql)}
    WHERE m.bot_id = ${id}::uuid AND ${chatPreview(sql)}
    ORDER BY m.seq DESC LIMIT 1`.pipe(Effect.map((rows) => rows[0]));
}

function markBotRead(sql: SqlClient.SqlClient, core: BotCore, user: string, id: string, throughSeq: bigint) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* core.owned(user, id, true);

      if (throughSeq < 0n || throughSeq > 9223372036854775807n)
        return yield* Effect.fail(new Invalid("invalid read sequence"));
      // A stale tab can only acknowledge messages it observed, never future messages.
      yield* sql`UPDATE bots SET last_read_seq = greatest(last_read_seq, least(${throughSeq}, coalesce((SELECT max(seq) FROM bot_messages WHERE bot_id = ${id}::uuid), 0))), revision = revision + 1 WHERE id = ${id}::uuid`;

      const latest = yield* lastChatMessage(sql, id);

      return create(bots.BotSchema, {
        ...botView(yield* core.owned(user, id)),
        lastMessage: latest ? messageView(latest) : undefined,
      });
    }),
  );
}

/** Connector connections and credentials stay in the gateway. */
export function botMcp(sql: SqlClient.SqlClient, core: BotCore) {
  const { connections, owned, server, resolvedServer, servers } = core;

  return {
    connected: (user: string, botId: string) =>
      Effect.gen(function* () {
        yield* owned(user, botId);
        const links = (yield* connections.list(user, { botId })).filter((r) => r.status === "connected");
        const result: McpConnection[] = [];

        for (const l of links) result.push(yield* resolvedServer(user, l.id));

        return result;
      }),
    saveServer: (user: string, request: bots.SaveBotMcpServerRequest) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const old = request.id ? yield* server(user, request.id) : undefined;

          const account = yield* connections.save(
            user,
            create(connectors.SaveConnectorAccountRequestSchema, {
              id: request.id,
              connectorType: "custom",
              name: request.name,
              url: request.url,
              transport: request.transport,
              authKind: "headers",
              headers: request.headers,
              replaceCredentials: request.clearHeaders,
              expectedRevision: old ? BigInt(old.revision) : 0n,
            }),
          );

          const id = account.id;

          if (!request.enabled) yield* connections.status(yield* server(user, id), "disconnected");

          return (yield* servers(user)).find((s) => s.id === id)!;
        }),
      ),
    deleteServer: (user: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* lockModuleAdmission(sql, user);
          yield* server(user, id);
          yield* connections.disconnect(user, id);
          yield* sql`DELETE FROM connector_bot_grants WHERE account_id=${id}::uuid`;
          // Keep public configuration consistent with the normalized connection relation.
          yield* sql`UPDATE bots SET configuration = jsonb_set(configuration, '{mcpServerIds}', coalesce((SELECT jsonb_agg(v) FROM jsonb_array_elements_text(coalesce(configuration -> 'mcpServerIds', '[]')) v WHERE v <> ${id}), '[]')), revision = revision + 1 WHERE owner_user_id = ${user}::uuid`;
        }),
      ),
  };
}

function ownerApprovalView(a: ApprovalRow & { source_context: string | null }) {
  // The UI reads the first line as the action, even when typed fields replace the remaining lines.
  const separator = a.kind === "question" ? "\n" : " · ";
  const prompt = a.kind === "question" ? a.prompt : a.prompt.replace(/^Needs approval · /, "");

  return approvalView({ ...a, prompt: a.source_context ? `${a.source_context}${separator}${prompt}` : a.prompt });
}

function ownerApprovals(sql: SqlClient.SqlClient, id: string) {
  // Cards deliberately reach the owner; external messages and streaming remain conversation scoped.
  return sql<ApprovalRow & { source_context: string | null }>`SELECT a.*, c.arguments,
              (c.tool ->> 'source' = 'platform' AND c.tool ->> 'name' = 'answer_interaction') AS prepared,
              (c.tool ->> 'source' = 'platform' AND c.tool ->> 'name' = 'set_canopy_preference') AS preference_change,
              (c.tool ->> 'source' = 'platform' AND c.tool ->> 'name' = 'archive_threads') AS archive_batch,
              t.routine_title, rk.kind AS routine_kind,
              CASE WHEN a.kind = 'question' THEN c.arguments -> 'options' END AS options,
              CASE WHEN x.id IS NOT NULL THEN concat('External task · ', initcap(ma.provider), ' account ', ma.name,
                ' · channel ', x.channel_id, ' · thread ', x.thread_id,
                CASE WHEN a.kind = 'question' THEN E'\nYour answer goes to the bot for this external task. Keep private details out.' ELSE '' END)
              END AS source_context
        FROM bot_approvals a JOIN bot_turns t ON t.id = a.turn_id LEFT JOIN bot_tool_calls c ON c.id = a.id
        LEFT JOIN bot_routines rk ON rk.id = t.routine_id
        LEFT JOIN bot_channel_conversations x ON x.id=t.conversation_id
        LEFT JOIN bot_channel_routes r ON r.id=x.route_id LEFT JOIN messenger_accounts ma ON ma.id=r.account_id
        WHERE a.bot_id = ${id}::uuid ORDER BY a.created_at, a.id`;
}
