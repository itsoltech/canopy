import { saveDisplayNames } from "./display-names.ts";
import { routeView } from "./store-routes.ts";
import { invalidateChannelSources } from "./channel-context-invalidation.ts";
import { arrayValues, rowLock, textArray, readStrings } from "./sql.ts";
import { lockedOwnerModule } from "../store/module-access.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/store.ts";
import { storageText } from "../store/event-text.ts";
import { recordChannelEvent } from "./channel-context-events.ts";
import { messengerAdapter } from "./adapters.ts";
import type { MessengerProvider } from "./provider.ts";
import { MAX_SLACK_MESSAGE_FILES } from "./slack-events.ts";
import type { MessengerAccounts } from "./store-accounts.ts";
import { recordTelegramHistory } from "./telegram-history-store.ts";
import type {
  AccountLease,
  ConversationRow,
  MessengerEvent,
  MessengerIngestOutcome,
  RouteIngestOutcome,
  RouteRow,
  MessengerRoute,
} from "./types.ts";

interface RecordedMessage {
  id: string;
  received_at: Date | string;
  author_id: string;
  deleted: boolean;
  state: string;
  slack_file_ids: string[] | string;
  source_edited: boolean;
}

/** Without native threads, a reply to a message from an existing conversation continues that conversation. */
function replyThread(sql: SqlClient.SqlClient, route: MessengerRoute, event: MessengerEvent) {
  return Effect.gen(function* () {
    if (!event.replyTo || event.threadId || event.direct) return event;

    const [conversation] = yield* sql<{ thread_id: string }>`SELECT c.thread_id FROM bot_channel_conversations c
      WHERE c.route_id=${route.id} AND c.channel_id=${event.channelId} AND (
        EXISTS(SELECT 1 FROM messenger_outbound o WHERE o.account_id=${route.accountId}
          AND o.channel_id=${event.channelId} AND o.message_id=${event.replyTo} AND o.conversation_id=c.id)
        OR EXISTS(SELECT 1 FROM bot_channel_messages m WHERE m.conversation_id=c.id AND m.message_id=${`${event.replyTo}:0`}))
      ORDER BY c.open_until DESC LIMIT 1`;

    return conversation ? { ...event, threadId: conversation.thread_id } : event;
  });
}

/** Provider file references (column slack_file_ids predates other providers). Adapters validate their shape
 * when mapping events and again before downloading; here only their number and size are bounded. */
function boundedFileIds(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0 && value.length <= 2048))].slice(
    0,
    MAX_SLACK_MESSAGE_FILES,
  );
}

function bufferEvent(
  sql: SqlClient.SqlClient,
  route: MessengerRoute,
  source: MessengerEvent,
  now: Date,
  capturedAlready = false,
) {
  return Effect.gen(function* () {
    const event = yield* replyThread(sql, route, source);
    const kind = event.kind ?? "message";
    const threadId = route.delivery === "reply" && !event.direct && !event.threadId ? event.messageId : event.threadId;
    const sourceKey = `${event.messageId}:0`;

    const recognized = sql`EXISTS(SELECT 1 FROM bot_channel_messages m
      WHERE m.conversation_id=c.id AND m.message_id=${sourceKey})`;

    let conversation = (yield* sql<ConversationRow>`SELECT c.* FROM bot_channel_conversations c
      WHERE c.route_id=${route.id} AND c.channel_id=${event.channelId} AND (
        ${recognized} OR (${kind === "message"} AND (
          c.thread_id=${threadId} OR (${!event.threadId && !event.mention && !event.direct && route.delivery === "reply"}
          AND c.root_author_id=${event.authorId} AND (c.open_until>${now} OR EXISTS(
            SELECT 1 FROM bot_turns t WHERE t.conversation_id=c.id AND t.status IN ('queued','running','waiting')))))))
      ORDER BY ${recognized} DESC,(c.thread_id=${threadId}) DESC,c.open_until DESC LIMIT 1 ${rowLock(sql)}`)[0];

    const original = conversation
      ? (yield* sql<RecordedMessage>`SELECT CAST(id AS TEXT) AS id,received_at,author_id,deleted,state,slack_file_ids,source_edited FROM bot_channel_messages WHERE conversation_id=${conversation.id}
        AND message_id=${sourceKey}`)[0]
      : undefined;

    const fileIds = boundedFileIds(event.fileIds ?? []);
    let receivedAt: Date | string = now;

    if (conversation && original) {
      if (
        original.deleted ||
        (kind !== "delete" && !route.userIds.includes(original.author_id)) ||
        (event.authorId && original.author_id !== event.authorId)
      )
        return "original_message_ignored" as const;

      if (kind === "delete") {
        yield* sql`UPDATE bot_channel_messages SET text=CASE WHEN state='buffered' THEN '' ELSE text END,
          deleted=true,slack_file_ids=${textArray(sql, [])} WHERE conversation_id=${conversation.id}
          AND source_message_id=${event.messageId}`;

        return "message_deleted" as const;
      }

      if (kind === "message") {
        // Socket Mode may report the same message as both app_mention and message, with files on only one.
        // An original callback may complete a buffered message, but cannot overwrite an edit or reopen delivery.
        if (fileIds.length && original.state === "buffered" && !original.source_edited)
          yield* sql`UPDATE bot_channel_messages SET slack_file_ids=${textArray(sql, boundedFileIds([...readStrings(original.slack_file_ids), ...fileIds]))}
            WHERE id=CAST(${original.id} AS BIGINT)`;

        return "duplicate_message" as const;
      }

      const processed = yield* sql`SELECT id FROM bot_channel_messages WHERE conversation_id=${conversation.id}
        AND source_message_id=${event.messageId} AND state<>'buffered' LIMIT 1`;

      if (processed.length) {
        // Processed text stays immutable. Removed Slack files stop authorizing new imports.
        yield* sql`UPDATE bot_channel_messages SET slack_file_ids=${textArray(
          sql,
          readStrings(original.slack_file_ids).filter((file) => fileIds.includes(file)),
        )},
          source_edited=true WHERE id=CAST(${original.id} AS BIGINT)`;

        return "message_updated" as const;
      }

      receivedAt = original.received_at;
      yield* sql`DELETE FROM bot_channel_messages WHERE conversation_id=${conversation.id}
        AND source_message_id=${event.messageId}`;
    } else if (kind !== "message") return "original_message_missing" as const;
    // A redelivered passive message cannot become a follow-up by finding a newer open conversation.
    else if (capturedAlready && !event.mention) return "duplicate_message" as const;

    const running = conversation
      ? yield* sql`SELECT id FROM bot_turns WHERE conversation_id=${conversation.id}
      AND status IN ('queued','running','waiting') LIMIT 1`
      : [];

    const follows = conversation && (new Date(conversation.open_until).getTime() > now.getTime() || running.length > 0);

    if (
      kind === "message" &&
      !route.observe &&
      !(event.direct && route.directMessages) &&
      !(event.mention && route.mentions) &&
      !follows
    )
      return "route_not_triggered" as const;

    if (!conversation) {
      conversation =
        (yield* sql<ConversationRow>`INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,direct,open_until,root_author_id)
        VALUES(${Bun.randomUUIDv7()},${route.id},${event.channelId},${threadId},${event.direct},${new Date(now.getTime() + 300_000)},${!event.direct && !event.threadId && route.delivery === "reply" ? event.authorId : null})
        RETURNING *`)[0]!;
    }

    // Split by Unicode code points, retaining every fragment durably within the per-batch byte budget.
    const fragments = event.text.match(/[\s\S]{1,4000}/gu) ?? [""];

    for (const [index, fragment] of fragments.entries()) {
      const text = fragments.length > 1 ? `[Message part ${index + 1}/${fragments.length}]\n${fragment}` : fragment;
      yield* sql`INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,author_name,text,provider_timestamp,received_at,slack_file_ids,source_edited)
        VALUES(${conversation.id},${`${event.messageId}:${index}`},${event.messageId},${event.authorId},${event.authorName ? storageText(event.authorName).slice(0, 256) : null},${text},${event.timestamp},${receivedAt},${textArray(sql, index === 0 ? fileIds : [])},${kind === "edit"})
        ON CONFLICT(conversation_id,message_id) DO NOTHING`;
    }

    yield* sql`UPDATE bot_channel_conversations SET first_received_at=coalesce(first_received_at,${now}),
      last_received_at=${now},open_until=${new Date(now.getTime() + 300_000)} WHERE id=${conversation.id}`;

    return kind === "edit" ? ("message_updated" as const) : ("buffered" as const);
  });
}

export function messengerIngest(sql: SqlClient.SqlClient, accounts: MessengerAccounts) {
  return (owner: string, source: MessengerEvent, lease: AccountLease, now: Date) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (
          lease.accountId !== source.accountId ||
          !source.id ||
          source.id.length > 240 ||
          !source.channelId ||
          source.channelId.length > 80 ||
          !source.messageId ||
          source.messageId.length > 100 ||
          source.threadId.length > 100 ||
          (source.replyTo?.length ?? 0) > 100 ||
          (!source.authorId && source.kind !== "delete") ||
          source.authorId.length > 80 ||
          source.timestamp.length > 100 ||
          source.text.length > 100_000
        )
          return yield* Effect.fail(new Invalid("Invalid messenger event"));

        if (!(yield* lockedOwnerModule(sql, owner, "bots")))
          return ["bots_disabled"] satisfies MessengerIngestOutcome[];
        yield* accounts.fenced(owner, lease, now);

        const [account] = yield* sql<{ provider: MessengerProvider }>`SELECT provider FROM messenger_accounts
          WHERE id=${source.accountId}`;

        const provider = account!.provider;
        const reference = messengerAdapter(provider).fileReference;
        // Only references in the account provider's shape are stored; downloads check them again.
        const fileIds = (source.fileIds ?? []).filter((id) => reference.test(id));

        // Only Telegram includes the author's name in the bot's input. Other names are for the owner.
        const { authorName, ...message } = source;

        const event = {
          ...message,
          ...(provider === "telegram" && authorName && { authorName }),
          ...(source.fileIds && { fileIds }),
          text: provider === "telegram" && !source.direct ? storageText(source.text) : source.text,
        };

        const accepted = yield* sql`INSERT INTO messenger_events(account_id,event_id,received_at)
      VALUES(${event.accountId},${event.id},${now}) ON CONFLICT DO NOTHING RETURNING event_id`;

        if (!accepted.length) return ["duplicate_event"] satisfies MessengerIngestOutcome[];

        const routes = yield* sql<RouteRow>`SELECT r.* FROM bot_channel_routes r JOIN bots b ON b.id=r.bot_id
      WHERE r.account_id=${event.accountId} AND r.owner_user_id=${owner} AND b.owner_user_id=${owner}
      AND r.deleted_at IS NULL AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
      AND (${event.authorId} IN (${arrayValues(sql, sql`r.user_ids`)}) OR ${event.kind === "delete" || Boolean(event.ownMutation)})
      AND ((${event.direct} AND r.direct_messages) OR (NOT ${event.direct} AND ${event.channelId} IN (${arrayValues(sql, sql`r.channel_ids`)})))`;

        if (!routes.length) return ["no_matching_route"] satisfies MessengerIngestOutcome[];

        const outcomes = new Set<RouteIngestOutcome>();

        for (const row of routes) {
          const route = routeView(row);

          if (provider === "telegram" && !event.direct) {
            const historyOutcome = yield* recordTelegramHistory(sql, route, event);
            outcomes.add(historyOutcome ?? (yield* bufferEvent(sql, route, event, now)));
            continue;
          }

          const channel = yield* recordChannelEvent(sql, route, event);

          const outcome = channel.blocked
            ? "original_message_ignored"
            : yield* bufferEvent(sql, route, channel.event, now, channel.capturedAlready);

          // An edited message from before capture can still be evidence for an admitted turn.
          if (channel.inheritedMutation && (outcome === "message_updated" || outcome === "message_deleted")) {
            yield* sql`UPDATE slack_channel_contexts SET epoch=epoch+1
              WHERE route_id=${route.id} AND channel_id=${event.channelId}`;
            yield* invalidateChannelSources(sql, route.id, event.channelId, event.messageId);
          }

          outcomes.add(outcome);
        }

        if (outcomes.has("buffered") || outcomes.has("message_updated") || outcomes.has("route_not_triggered"))
          yield* saveDisplayNames(sql, owner, source);

        return [...outcomes];
      }),
    );
}
