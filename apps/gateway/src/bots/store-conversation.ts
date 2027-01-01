import { SLACK_EDIT_ACTION, SLACK_POST_ACTION } from "../connectors/slack-post-action.ts";
import { namedMessengerMessages } from "../messengers/display-names.ts";
import { uuidPart } from "../messengers/shared-origin.ts";
import { approvalRows, messageRows, isSqlite, uuidSet } from "./storage.ts";
import { withReadSnapshot } from "@canopy/db/sqlite-client";
import { create } from "@bufbuild/protobuf";
import { triggerStore } from "./triggers.ts";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { bots, connectors } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { previewTurns } from "./preview-turns.ts";
import { conversationActivity } from "./conversation-activity.ts";
import { chatActivity, privateChatTurn } from "./chat-activity.ts";
import { lockModuleAdmission } from "../store/module-access.ts";
import { Invalid } from "../store/store.ts";
import { botHistory } from "./history.ts";
import { nextHop } from "./policy.ts";
import type { BotTurn, McpConnection, StoredCall } from "./types.ts";
import {
  approvalDeadline,
  approvalView,
  botConfiguration,
  botView,
  messageView,
  pluginProposalFile,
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
import { botChatProjectionScope, botViewCursor } from "./view-cursor.ts";

function scheduledRoutineActivity(sql: SqlClient.SqlClient) {
  // Soft deletion ends scheduling. It must not put past lifecycle events back in the conversation.
  return sql`CASE WHEN m.sender_id='activity' AND m.kind='event' AND m.recipient_id='user'
    AND m.message_key IN ('activity:routine-started','activity:routine-completed',
      'activity:routine-failed','activity:routine-interrupted')
    THEN EXISTS(SELECT 1 FROM bot_routines r WHERE r.id=t.routine_id AND r.kind='routine'
      AND r.bot_id=t.bot_id AND t.bot_id=m.bot_id) ELSE false END`;
}

/** A harness retry moves the same input event to a new turn. Follow only failed attempts of this private chat. */
function answeredQuestionId(sql: SqlClient.SqlClient) {
  const id = uuidPart(sql, sql`attempt.request_key`, 2);

  return sql`CASE WHEN m.message_key='input' AND m.sender_id='system' AND m.kind='event'
    AND m.bot_id=t.bot_id AND m.recipient_id=CAST(t.bot_id AS TEXT) AND m.exchange_id IS NULL
    AND m.messenger_label IS NULL AND t.hops=0 AND t.resume_approval_id IS NULL AND ${privateChatTurn(sql)}
    THEN (WITH RECURSIVE attempts(request_key) AS (
      SELECT t.client_request_id UNION SELECT old.client_request_id FROM attempts attempt
      JOIN bot_turns old ON old.id=${id} AND attempt.request_key='retry:'||old.id
      JOIN bot_harness_turns h ON h.turn_id=old.id AND h.bot_id=old.bot_id
      WHERE old.bot_id=t.bot_id AND old.status='failed' AND old.hops=0 AND ${privateChatTurn(sql, sql`old`)}
    ) SELECT a.id FROM attempts attempt
      JOIN bot_approvals a ON a.id=${id} AND attempt.request_key='parked:'||a.id
      JOIN bot_turns src ON src.id=a.turn_id AND src.bot_id=a.bot_id
      WHERE a.bot_id=t.bot_id AND a.kind='question' AND a.parked AND a.status='approved'
        AND src.hops=0 AND ${privateChatTurn(sql, sql`src`)})
    END`;
}

type ChatPage = Partial<Pick<bots.WatchBotConversationRequest, "pageSize" | "beforeSeq" | "omitRoutineActivity">> & {
  linked?: bots.ListThreadApprovalsResponse | undefined;
};

function pendingReminders(sql: SqlClient.SqlClient, id: string) {
  return sql<{
    id: string;
    prompt: string;
    run_at: Date;
  }>`SELECT id, prompt, run_at FROM bot_wakeups WHERE bot_id = ${id} AND NOT delivered AND NOT cancelled ORDER BY run_at`.pipe(
    Effect.map((rows) =>
      rows.map((r) =>
        create(bots.BotReminderSchema, { id: r.id, prompt: r.prompt, runAt: timestampFromDate(new Date(r.run_at)) }),
      ),
    ),
  );
}

/** Conversations: messages, reads, exchanges and bot-to-bot sends. */
export function botConversation(sql: SqlClient.SqlClient, core: BotCore) {
  const { owned, changed, active, enqueue, routines } = core;

  return {
    markRead: (user: string, id: string, throughSeq: bigint) => markBotRead(sql, core, user, id, throughSeq),
    botWithPendingApprovals: (user: string, id: string) => botWithPendingApprovals(sql, core, user, id),
    conversation: (user: string, id: string, cursor?: string, page: ChatPage = {}) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const { pageSize = 0, beforeSeq = 0n, omitRoutineActivity = false, linked } = page;

          if (cursor !== undefined && !isSqlite(sql))
            yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
          // Legacy callers may already be inside a writable bot action. UI checkpoints use one MVCC snapshot.
          const bot = yield* owned(user, id, cursor === undefined);

          const checkpoint =
            cursor !== undefined
              ? yield* botViewCursor(
                  sql,
                  bot.owner_user_id,
                  botChatProjectionScope(bot.id, bot.history_generation, omitRoutineActivity),
                  cursor,
                  bot.id,
                )
              : undefined;

          const reset = beforeSeq > 0n && !checkpoint?.selection;
          const before = reset ? 0n : beforeSeq;
          const selection = beforeSeq > 0n ? undefined : checkpoint?.selection;
          const limit = !selection && pageSize ? Math.min(pageSize, 100) : 0;

          const activityEvent = scheduledRoutineActivity(sql);

          const rows =
            yield* sql<MessageRow>`SELECT * FROM (SELECT m.*, CAST(m.seq AS TEXT) AS message_seq, t.status AS turn_status,
          c.result -> 'changes' AS setting_changes, ${pluginProposalFile(sql)}, ${omitRoutineActivity ? sql`false` : activityEvent} AS routine_activity,
          ${answeredQuestionId(sql)} AS answered_question_id,
          CASE WHEN m.message_key='input' AND m.kind='event' AND m.sender_id NOT IN ('user','system','activity')
            AND m.recipient_id=CAST(t.bot_id AS TEXT) AND m.exchange_id IS NULL AND m.messenger_label IS NULL
            AND t.conversation_id IS NULL AND t.routine_id IS NULL
            AND (t.client_request_id LIKE 'thread:%' OR t.client_request_id LIKE 'report:%')
          THEN substr(t.input,1,8192) END AS thread_report
        FROM bot_messages m JOIN bot_turns t ON t.id = m.turn_id LEFT JOIN bot_tool_calls c ON ${selfCall(sql)}
        WHERE m.bot_id = ${id} AND (m.sender_id='activity' OR ${chatPreview(sql)})
          ${omitRoutineActivity ? sql`AND NOT (${activityEvent})` : sql``}
          AND (${!selection} OR m.id IN (${uuidSet(sql, selection?.ids ?? [])})
          OR m.turn_id IN (${uuidSet(sql, selection?.turns ?? [])}))
          AND (${before === 0n} OR m.seq<${before}) ORDER BY m.seq DESC ${limit ? sql`LIMIT ${limit + 1}` : sql``}) recent ORDER BY seq`.pipe(
              messageRows(sql),
            );

          const hasMore = !!limit && rows.length > limit;
          const messages = yield* namedMessengerMessages(sql, user, id, hasMore ? rows.slice(1) : rows);

          // The preview participates in the controls digest. Keep it identical to lastChatMessage on a delta.
          const tail = rows.at(-1);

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
          const previews = beforeSeq === 0n ? yield* previewTurns(sql, bot, linked?.previewTurns ?? []) : [];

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
              ...(linked?.approvals ?? []),
            ],
            ...activity,
            chatActivity: yield* chatActivity(sql, bot, previews),
            previewTurns: previews,
            revision: BigInt(bot.revision),
            cursor: checkpoint?.cursor ?? "",
            historyBeforeSeq: BigInt(messages[0]?.message_seq ?? messages[0]?.seq ?? 0),
            historyHasMore: hasMore,
            historyReset: reset,
            baseCursor: selection ? (cursor ?? "") : "",
            delta: !!selection,
            removedMessageIds: selection?.ids ?? [],
            routines: yield* routines.routines(user, id),
            triggers: yield* triggerStore(sql, core).triggers(user, id),
            reminders: yield* pendingReminders(sql, id),
          });
        }),
      ),
    exchange: (user: string, id: string) =>
      sql<MessageRow>`SELECT m.*, CAST(m.seq AS TEXT) AS message_seq FROM bot_messages m JOIN bots b ON b.id = m.bot_id JOIN bot_turns t ON t.id = m.turn_id
      WHERE m.exchange_id = ${id} AND b.owner_user_id = ${user} AND b.deleted_at IS NULL AND (t.reply_to_bot_id IS NOT NULL OR t.remote_recipient_ref IS NOT NULL) AND m.message_key IN ('input','answer') ORDER BY m.seq`
        .pipe(messageRows(sql))
        .pipe(Effect.map((r) => r.map(messageView))),
    history: (turn: BotTurn, currentTurnOnly = false, includeOwnerMessageIds = false, shared?: boolean) =>
      botHistory(sql, turn, currentTurnOnly, includeOwnerMessageIds, shared),
    sendToBot: (user: string, turn: BotTurn, call: StoredCall) =>
      Effect.gen(function* () {
        const target = requiredString(call.arguments, "bot_id", 100);

        if (target.toLowerCase() === turn.bot_id) return yield* Effect.fail(new Invalid("choose another bot"));
        const hops = nextHop(turn.hops);
        nextHop(hops); // reserve the reply's hop, like notify in the agent bus
        const sender = yield* owned(user, turn.bot_id);
        const recipient = yield* active(user, target);
        yield* enqueue(
          user,
          recipient.id,
          `Message from ${botConfiguration(sender).name}: ${requiredString(call.arguments, "text")}`,
          `bot:${call.id}`,
          { hops, sender: turn.bot_id, replyTo: turn.bot_id, exchangeId: call.id, event: true },
        );
        yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text, exchange_id)
        VALUES (${uuid()}, ${turn.bot_id}, ${turn.id}, ${call.id}, ${turn.bot_id}, ${recipient.id}, 'event', ${`Messaged ${botConfiguration(recipient).name}`}, ${call.id}) ON CONFLICT(turn_id, message_key) DO NOTHING`;
        yield* changed(sender.id);

        return { bot_id: recipient.id, exchange_id: call.id, status: "queued" };
      }),
  };
}

/**
 * The tool call behind a bot's own message (`self:<call id>`). Matching on `'self:' || c.id::text` cannot use the
 * primary key, so PostgreSQL rescanned every tool call for each message, through a temporary file.
 */
function selfCall(sql: SqlClient.SqlClient) {
  if (isSqlite(sql)) return sql`c.id = CASE WHEN substr(m.message_key,1,5)='self:' THEN substr(m.message_key,6) END`;

  return sql`c.id = CASE WHEN m.message_key ~ '^self:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN substr(m.message_key, 6)::uuid END`;
}

/** Source-labelled conversation messages appear in previews. Operational activity stays in the timeline. */
function lastChatMessage(sql: SqlClient.SqlClient, id: string) {
  return sql<MessageRow>`SELECT m.*, CAST(m.seq AS TEXT) AS message_seq, t.status AS turn_status, c.result -> 'changes' AS setting_changes
    FROM bot_messages m JOIN bot_turns t ON t.id = m.turn_id
    LEFT JOIN bot_tool_calls c ON ${selfCall(sql)}
    WHERE m.bot_id = ${id} AND ${chatPreview(sql)}
    ORDER BY m.seq DESC LIMIT 1`
    .pipe(messageRows(sql))
    .pipe(Effect.map((rows) => rows[0]));
}

function markBotRead(sql: SqlClient.SqlClient, core: BotCore, user: string, id: string, throughSeq: bigint) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* core.owned(user, id, true);

      if (throughSeq < 0n || throughSeq > 9223372036854775807n)
        return yield* Effect.fail(new Invalid("invalid read sequence"));
      // A stale tab can only acknowledge messages it observed, never future messages.
      yield* sql`UPDATE bots SET last_read_seq = ${isSqlite(sql) ? sql`max` : sql`greatest`}(last_read_seq, ${isSqlite(sql) ? sql`min` : sql`least`}(${throughSeq}, coalesce((SELECT max(seq) FROM bot_messages WHERE bot_id = ${id}), 0))), revision = revision + 1 WHERE id = ${id}`;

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
          yield* sql`DELETE FROM connector_bot_grants WHERE account_id=${id}`;
          // Keep public configuration consistent with the normalized connection relation.
          yield* sql`UPDATE bots SET configuration = ${
            isSqlite(sql)
              ? sql`json_set(configuration,'$.mcpServerIds',
              json(COALESCE((SELECT json_group_array(value ORDER BY key) FROM json_each(configuration,'$.mcpServerIds') WHERE value<>${id}), '[]')))`
              : sql`jsonb_set(configuration, '{mcpServerIds}', coalesce((SELECT jsonb_agg(v) FROM jsonb_array_elements_text(coalesce(configuration -> 'mcpServerIds', '[]')) v WHERE v <> ${id}), '[]'))`
          }, revision = revision + 1 WHERE owner_user_id = ${user}`;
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

function botWithPendingApprovals(sql: SqlClient.SqlClient, core: BotCore, user: string, id: string) {
  return withReadSnapshot(
    sql,
    Effect.gen(function* () {
      if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
      yield* core.requireEnabled(user);
      const bot = yield* core.active(user, id);
      const cards = yield* ownerApprovals(sql, bot.id, true);
      // AnswerBotApproval checks the deadline even before the expiry sweep.
      const now = Date.now();
      const approvals = cards.filter((card) => (approvalDeadline(card)?.getTime() ?? Infinity) > now);

      return create(bots.GetBotResponseSchema, {
        bot: botView(bot),
        pendingApprovals: { approvals: approvals.map(ownerApprovalView) },
      });
    }),
  );
}

function ownerApprovals(sql: SqlClient.SqlClient, id: string, pendingOnly = false) {
  // Cards deliberately reach the owner; external messages and streaming remain conversation scoped.
  return sql<ApprovalRow & { source_context: string | null }>`SELECT a.*, c.arguments,
              CASE WHEN c.tool->>'remoteName'=${SLACK_EDIT_ACTION} THEN 'Updated message'
                WHEN c.tool->>'remoteName'=${SLACK_POST_ACTION} AND c.arguments->'tasks' IS NOT NULL THEN 'Progress'
                WHEN c.tool->>'source' <> 'platform' THEN NULL
                WHEN c.tool->>'name' IN ('edit_slack_message','edit_telegram_message','edit_discord_message') THEN 'Updated message'
                WHEN c.tool->>'name' IN ('post_slack_message','post_telegram_message','post_discord_message') AND c.arguments->'tasks' IS NOT NULL THEN 'Progress'
                ELSE CASE c.tool ->> 'name'
                WHEN 'add_connector' THEN 'Connection'
                WHEN 'run_connector_batch' THEN 'Scope' WHEN 'resume_connector_batch' THEN 'Scope'
                WHEN 'delete_thread' THEN 'Deletion'
                WHEN 'answer_interaction' THEN 'Proposed answer' WHEN 'set_canopy_preference' THEN 'Effect'
                WHEN 'start_thread' THEN CASE WHEN c.arguments->>'pool_id' IS NOT NULL THEN 'Temporary worker' END
                WHEN 'archive_threads' THEN 'Threads' WHEN 'create_bot_group' THEN 'Members' END END AS prompt_field,
              t.routine_title, rk.kind AS routine_kind,
              CASE WHEN a.kind = 'question' THEN c.arguments -> 'options' END AS options,
              CASE WHEN x.id IS NOT NULL THEN concat('External task · ', upper(substr(ma.provider,1,1)) || substr(ma.provider,2), ' account ', ma.name,
                ' · channel ', x.channel_id, ' · thread ', x.thread_id,
                CASE WHEN a.kind = 'question' THEN '\nYour answer goes to the bot for this external task. Keep private details out.' ELSE '' END)
              END AS source_context
        FROM bot_approvals a JOIN bot_turns t ON t.id = a.turn_id LEFT JOIN bot_tool_calls c ON c.id = a.id
        LEFT JOIN bot_routines rk ON rk.id = t.routine_id
        LEFT JOIN bot_channel_conversations x ON x.id=t.conversation_id
        LEFT JOIN bot_channel_routes r ON r.id=x.route_id LEFT JOIN messenger_accounts ma ON ma.id=r.account_id
        WHERE a.bot_id = ${id} ${pendingOnly ? sql`AND a.status = 'pending'` : sql``}
        ORDER BY a.created_at, a.id`.pipe(approvalRows(sql));
}
