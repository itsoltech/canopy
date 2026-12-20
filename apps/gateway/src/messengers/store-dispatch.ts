import { currentBotInput, messengerRecipient } from "../bot-current-input.ts";
import { databaseNow, arrayValues, isSqlite, rowLock, readStrings } from "./sql.ts";
import { lockedOwnerModule, ownerModule } from "../store/module-access.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { activeConversation, currentChannelEpoch } from "./conversation-access.ts";
import { linkedMessengerActive } from "./linked-account.ts";
import type { MessengerProvider } from "./provider.ts";
import { inboundActivity } from "./store-activity.ts";
import type { ConversationRow, RouteRow, SteerInput } from "./types.ts";

interface BufferedMessage {
  id: string;
  source_message_id: string;
  author_id: string;
  author_name: string | null;
  text: string;
  slack_file_ids: string[] | string;
  provider_timestamp: string;
  received_at: Date | string;
  input_id: string | null;
  unconfirmed: boolean;
}

function messageLine(message: BufferedMessage) {
  return JSON.stringify({
    message_id: message.source_message_id,
    author: message.author_id,
    ...(message.author_name && { author_name: message.author_name }),
    timestamp: message.provider_timestamp,
    text: message.text,
  });
}

function resetBufferClock(sql: SqlClient.SqlClient, id: string, now: Date, started: boolean) {
  return sql`UPDATE bot_channel_conversations SET last_dispatched_at=CASE WHEN ${started} THEN ${now} ELSE last_dispatched_at END,
    first_received_at=(SELECT min(received_at) FROM bot_channel_messages WHERE conversation_id=${id} AND state='buffered' AND NOT deleted),
    last_received_at=(SELECT max(received_at) FROM bot_channel_messages WHERE conversation_id=${id} AND state='buffered' AND NOT deleted)
    WHERE id=${id}`;
}

function recoverUnconfirmed(sql: SqlClient.SqlClient, conversationId: string) {
  return Effect.gen(function* () {
    const pending = yield* sql<{ id: string }>`UPDATE bot_channel_inputs AS i SET status='unconfirmed'
      WHERE i.conversation_id=${conversationId} AND i.status='attempted' AND EXISTS (
        SELECT 1 FROM bot_turns t WHERE t.id=i.turn_id AND t.status NOT IN ('queued','running','waiting')) RETURNING id`;

    for (const row of pending)
      yield* sql`UPDATE bot_channel_messages SET state='buffered' WHERE input_id=${row.id} AND state='attempted'`;

    if (pending.length)
      yield* sql`UPDATE bot_channel_conversations SET first_received_at=coalesce(first_received_at,${databaseNow(sql)}),
        last_received_at=coalesce(last_received_at,${databaseNow(sql)}) WHERE id=${conversationId}`;
  });
}

function dispatchConversation(sql: SqlClient.SqlClient, owner: string, id: string, now: Date) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* lockedOwnerModule(sql, owner, "bots"))) return undefined;

      // Match bot runtime writers: bot, turn, account, conversation.
      const bots = yield* sql<{
        id: string;
        provider: MessengerProvider;
      }>`SELECT b.id,a.provider FROM bots b JOIN bot_channel_routes r ON r.bot_id=b.id
      JOIN bot_channel_conversations c ON c.route_id=r.id JOIN messenger_accounts a ON a.id=r.account_id
      WHERE c.id=${id} AND b.owner_user_id=${owner}
      AND r.owner_user_id=b.owner_user_id AND a.owner_user_id=b.owner_user_id
      AND b.deleted_at IS NULL AND b.archived_at IS NULL
      AND b.moved_to IS NULL AND r.deleted_at IS NULL AND a.enabled AND a.deleted_at IS NULL
      AND ${linkedMessengerActive(sql)}
      AND (c.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)}) OR (r.direct_messages AND c.direct)) ${rowLock(sql, sql`FOR UPDATE OF b SKIP LOCKED`)}`;

      if (!bots[0]) return undefined;
      const botId = bots[0].id;

      // Other chats may already be talking to this bot. Give this batch its own place in
      // the bot's serial queue; only messages with the same return address can steer a turn.
      const active = (yield* sql<{ id: string; status: string }>`SELECT id,status
      FROM bot_turns WHERE bot_id=${botId} AND conversation_id=${id} AND status IN ('queued','running','waiting')
      ORDER BY created_at,id LIMIT 1 ${rowLock(sql)}`)[0];

      // Revocation updates this row. Recheck in a fresh statement after obtaining the lock.
      yield* sql`SELECT a.id FROM messenger_accounts a JOIN bot_channel_routes r ON r.account_id=a.id
        JOIN bot_channel_conversations c ON c.route_id=r.id WHERE c.id=${id} ${rowLock(sql, sql`FOR UPDATE OF a`)}`;

      if (!(yield* activeConversation(sql, botId, id))) return undefined;

      const conversation = (yield* sql<
        ConversationRow & RouteRow
      >`SELECT c.*,r.bot_id,r.account_id,r.observe,r.delivery,r.user_ids,
        (r.channel_context AND c.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)})) AS channel_context
      FROM bot_channel_conversations c JOIN bot_channel_routes r ON r.id=c.route_id WHERE c.id=${id} ${rowLock(sql, sql`FOR UPDATE OF c`)}`)[0]!;

      yield* recoverUnconfirmed(sql, id);

      const messages =
        yield* sql<BufferedMessage>`SELECT CAST(m.id AS TEXT) AS id,m.source_message_id,m.author_id,m.author_name,m.text,m.slack_file_ids,m.provider_timestamp,m.received_at,m.input_id,i.status='unconfirmed' AS unconfirmed FROM bot_channel_messages m
      LEFT JOIN bot_channel_inputs i ON i.id=m.input_id WHERE m.conversation_id=${id} AND m.state='buffered'
      AND (${bots[0].provider !== "telegram"} OR m.text<>'' OR ${isSqlite(sql) ? sql`json_array_length(m.slack_file_ids)` : sql`cardinality(m.slack_file_ids)`}>0)
      AND NOT m.deleted AND m.author_id IN ${sql.in(readStrings(conversation.user_ids))} ORDER BY m.received_at,m.id LIMIT 40`;

      if (!messages.length) {
        yield* sql`UPDATE bot_channel_conversations SET first_received_at=NULL,last_received_at=NULL WHERE id=${id}`;

        return undefined;
      }

      const elapsed = now.getTime();
      const first = new Date(conversation.first_received_at ?? messages[0]!.received_at).getTime();
      const last = new Date(conversation.last_received_at ?? messages.at(-1)!.received_at).getTime();
      const quiet = conversation.observe ? 10_000 : 3000;
      const maximum = conversation.observe ? 30_000 : 10_000;

      const cooldown =
        conversation.observe && conversation.last_dispatched_at
          ? new Date(conversation.last_dispatched_at).getTime() + 60_000
          : 0;

      if ((!active && elapsed < cooldown) || (elapsed < last + quiet && elapsed < first + maximum)) return undefined;

      // A rejected steer waits for the next turn; never repeatedly send the same transient command.
      if (active && (conversation.channel_context || active.status !== "running" || messages.some((m) => m.input_id)))
        return undefined;
      const selected: BufferedMessage[] = [];
      let bytes = 256;

      for (const message of messages) {
        const size = Buffer.byteLength(messageLine(message)) + 1;

        if (selected.length && bytes + size > 32_000) break;
        selected.push(message);
        bytes += size;
      }

      // A Slack file must enter the native attachment pipeline of a fresh durable turn.
      if (active && selected.some((m) => readStrings(m.slack_file_ids).length)) return undefined;

      const warning = selected.some((m) => m.unconfirmed)
        ? "Delivery of these messages to the previous turn was unconfirmed. Do not repeat completed actions.\n"
        : "";

      const text = warning + selected.map(messageLine).join("\n");

      const inputId = Bun.randomUUIDv7();
      const turnId = active?.id ?? Bun.randomUUIDv7();

      if (!active) {
        yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input,conversation_id)
        VALUES(${turnId},${botId},${`messenger:${inputId}`},${text},${id})`;
        yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
        VALUES(${Bun.randomUUIDv7()},${botId},${turnId},'input','channel',${botId},'message',${text})`;
      }

      yield* sql`INSERT INTO bot_channel_inputs(id,conversation_id,turn_id,text,status)
      VALUES(${inputId},${id},${turnId},${text},${active ? "attempted" : "applied"})`;
      yield* sql`UPDATE bot_channel_messages SET state=${active ? "attempted" : "consumed"},input_id=${inputId}
      WHERE id IN ${sql.in(selected.map((m) => m.id))}`;

      if (!active) yield* inboundActivity(sql, turnId, inputId);
      yield* resetBufferClock(sql, id, now, !active);
      yield* sql`UPDATE bots SET revision=revision+1 WHERE id=${botId}`;

      if (!active) return "queued" as const;
      const provider = bots[0].provider;

      const source = {
        provider,
        sender: "channel",
        account_id: conversation.account_id,
        channel_id: conversation.channel_id,
        thread_id: conversation.thread_id,
        conversation_id: id,
      };

      return {
        id: inputId,
        botId,
        turnId,
        conversationId: id,
        text: currentBotInput(
          {
            turn_id: turnId,
            source,
            created_at: now.toISOString(),
            reply_recipient: messengerRecipient({
              provider,
              delivery: conversation.delivery,
              accountId: conversation.account_id,
              channelId: conversation.channel_id,
              threadId: conversation.thread_id,
            }),
          },
          text,
        ),
      } satisfies SteerInput;
    }),
  );
}

export function messengerDispatch(sql: SqlClient.SqlClient) {
  const dispatchBatch = (owner: string, now: Date) =>
    Effect.gen(function* () {
      // Start with the two sparse queues before checking routes for the candidate conversations.
      // CROSS JOIN keeps SQLite from walking a busy route's entire conversation history.
      const candidates = yield* sql<{ id: string; kind: "inbound" | "outbound" }>`WITH pending(id) AS (
          SELECT id FROM bot_channel_conversations WHERE first_received_at IS NOT NULL
          UNION
          SELECT i.conversation_id FROM bot_channel_inputs i JOIN bot_turns t ON t.id=i.turn_id
          WHERE i.status='attempted' AND t.status NOT IN ('queued','running','waiting')
        ), inbound AS (
          SELECT c.id,c.first_received_at FROM pending CROSS JOIN bot_channel_conversations c
          JOIN bot_channel_routes r ON r.id=c.route_id JOIN messenger_accounts a ON a.id=r.account_id
          WHERE c.id=pending.id AND r.owner_user_id=${owner} AND a.owner_user_id=r.owner_user_id AND ${ownerModule(sql, owner, "bots")}
          AND r.deleted_at IS NULL AND a.enabled AND a.deleted_at IS NULL AND ${linkedMessengerActive(sql)}
          AND (c.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)}) OR (r.direct_messages AND c.direct))
          ORDER BY c.first_received_at NULLS FIRST,c.id LIMIT 100
        )
        SELECT id,'inbound' AS kind,first_received_at FROM inbound
        UNION ALL
        SELECT a.id,'outbound',NULL FROM messenger_accounts a
        WHERE a.owner_user_id=${owner} AND a.enabled AND a.deleted_at IS NULL
          AND EXISTS(SELECT 1 FROM messenger_outbound o
            WHERE o.account_id=a.id AND o.status='pending' AND o.available_at<=${now})
        ORDER BY first_received_at NULLS FIRST,id`;

      const steers: SteerInput[] = [];
      const outbound = new Set<string>();
      let queued = false;

      for (const candidate of candidates) {
        if (candidate.kind === "outbound") {
          outbound.add(candidate.id);
          continue;
        }

        const result = yield* dispatchConversation(sql, owner, candidate.id, now);

        if (result === "queued") queued = true;
        else if (result) steers.push(result);
      }

      return { steers, outbound, queued };
    });

  return {
    dispatchBatch,
    dispatch: (owner: string, now: Date) => dispatchBatch(owner, now).pipe(Effect.map((batch) => batch.steers)),
    settleSteer: (owner: string, inputId: string, applied: boolean, expectedTurnId?: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          // A journal acknowledgement already holds this lock. A transient rejection must take it
          // before touching the input and buffer, so it cannot race conversation retirement.
          const bot = yield* sql<{
            id: string;
          }>`SELECT b.id FROM bot_channel_inputs i JOIN bot_turns t ON t.id=i.turn_id
            JOIN bots b ON b.id=t.bot_id WHERE i.id=${inputId} AND b.owner_user_id=${owner}
            AND b.deleted_at IS NULL ${rowLock(sql, sql`FOR UPDATE OF b`)}`;

          if (!bot.length) return;

          const rows = yield* sql<{ turn_id: string; text: string }>`UPDATE bot_channel_inputs AS i
        SET status=${applied ? "applied" : "dropped"} FROM bot_turns t JOIN bots b ON b.id=t.bot_id
        JOIN bot_channel_conversations c ON c.id=t.conversation_id
        JOIN bot_channel_routes r ON r.id=c.route_id JOIN messenger_accounts a ON a.id=r.account_id
        WHERE i.conversation_id=c.id AND r.bot_id=b.id AND r.owner_user_id=b.owner_user_id
        AND a.owner_user_id=b.owner_user_id AND (NOT ${applied} OR (b.deleted_at IS NULL AND b.archived_at IS NULL
          AND b.moved_to IS NULL AND r.deleted_at IS NULL AND a.enabled AND a.deleted_at IS NULL
          AND ${linkedMessengerActive(sql)} AND ${currentChannelEpoch(sql)}
          AND (c.channel_id IN (${arrayValues(sql, sql`r.channel_ids`)}) OR (r.direct_messages AND c.direct))))
        AND i.id=${inputId} AND i.turn_id=t.id AND b.owner_user_id=${owner} AND i.status='attempted' AND (CAST(${expectedTurnId ?? null} AS TEXT) IS NULL OR i.turn_id=${expectedTurnId ?? null})
        RETURNING turn_id,text`;

          const row = rows[0];

          if (!row) return;
          yield* sql`UPDATE bot_channel_messages SET state=${applied ? "consumed" : "buffered"} WHERE input_id=${inputId}`;

          if (applied) {
            yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
          VALUES(${Bun.randomUUIDv7()},${bot[0]!.id},${row.turn_id},${`steer:${inputId}`},'channel',${bot[0]!.id},'message',${row.text})
          ON CONFLICT DO NOTHING`;
            yield* inboundActivity(sql, row.turn_id, inputId);
          } else
            yield* sql`UPDATE bot_channel_conversations SET first_received_at=coalesce(first_received_at,${databaseNow(sql)}),
          last_received_at=coalesce(last_received_at,${databaseNow(sql)}) WHERE id=(SELECT conversation_id FROM bot_channel_inputs WHERE id=${inputId})`;
        }),
      ),
  };
}
