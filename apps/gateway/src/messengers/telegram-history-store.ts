import { isSqlite } from "./sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { BotTurn } from "../bots/types.ts";
import { storageText } from "../store/event-text.ts";
import { requireMessagingTurn } from "./messaging-turn.ts";
import { activeMessengerSubscription } from "./store-bot-subscriptions.ts";
import { MAX_TELEGRAM_TEXT_LENGTH, validTelegramMessageId } from "./telegram-text.ts";
import type { MessengerEvent, MessengerRoute } from "./types.ts";

function telegramSequence(value: string) {
  const number = Number(value);

  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

/** Called for Telegram groups and broadcasts under the ingest account lock. */
export function recordTelegramHistory(sql: SqlClient.SqlClient, route: MessengerRoute, event: MessengerEvent) {
  return Effect.gen(function* () {
    if (
      event.ownMutation ||
      event.kind === "delete" ||
      !route.userIds.includes(event.authorId) ||
      !/^-\d+$/.test(event.channelId) ||
      !validTelegramMessageId(event.messageId)
    )
      return "original_message_ignored" as const;
    const edit = event.kind === "edit";
    const editDate = edit ? telegramSequence(event.editedTimestamp ?? event.timestamp) : null;
    const authorName = event.authorName ? storageText(event.authorName) : null;

    // Telegram can send two edits in the same second. update_id breaks that tie, while
    // edit_date wins across polling gaps long enough for Telegram to reset update_id.
    const changed = yield* sql`INSERT INTO telegram_channel_history AS h
      (route_id,channel_id,message_id,author_id,author_name,text,provider_timestamp,edit_date,update_id)
      VALUES(${route.id},${event.channelId},${Number(event.messageId)},${event.authorId},substr(${authorName},1,256),
        substr(${event.text},1,${MAX_TELEGRAM_TEXT_LENGTH}),${event.timestamp},${editDate},${telegramSequence(event.id)})
      ON CONFLICT(route_id,channel_id,message_id) DO UPDATE SET text=excluded.text,
        author_name=coalesce(excluded.author_name,h.author_name),edit_date=excluded.edit_date,update_id=excluded.update_id
      WHERE h.author_id=excluded.author_id AND excluded.edit_date IS NOT NULL AND
        (h.edit_date IS NULL OR (h.edit_date,h.update_id)<(excluded.edit_date,excluded.update_id))
      RETURNING message_id`;

    if (!changed.length) return edit ? ("original_message_ignored" as const) : ("duplicate_message" as const);

    if (event.authorId === event.channelId)
      return edit ? ("message_updated" as const) : ("route_not_triggered" as const);

    // Switching off both group triggers also closes follow-ups to an earlier open conversation.
    // Edits can still revoke attachment references from previously delivered inputs.
    if (!edit && !route.mentions && !route.observe) return "route_not_triggered" as const;

    return undefined;
  });
}

interface HistoryMessage {
  message_id: string;
  author_id: string;
  author_name: string | null;
  text: string;
  timestamp: string;
}

export function readTelegramHistory(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: BotTurn,
  accountId: string,
  channelId: string,
  beforeMessageId?: string,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
      yield* requireMessagingTurn(sql, owner, turn);

      const route = yield* activeMessengerSubscription(sql, owner, turn.bot_id, accountId, channelId, "telegram");
      const pageSize = 15;

      const rows =
        yield* sql<HistoryMessage>`SELECT CAST(h.message_id AS TEXT) AS message_id,h.author_id,h.author_name,h.text,h.provider_timestamp AS timestamp
        FROM telegram_channel_history h WHERE h.route_id=${route.id} AND h.channel_id=${channelId}
          AND h.author_id IN ${sql.in(route.user_ids)} AND h.text<>''
          ${beforeMessageId ? sql`AND h.message_id<CAST(${beforeMessageId} AS INTEGER)` : sql``}
        ORDER BY h.message_id DESC LIMIT ${pageSize + 1}`;

      return {
        messages: rows
          .slice(0, pageSize)
          .map(({ author_name, ...message }) => ({ ...message, ...(author_name && { author_name }) })),
        next_cursor: rows.length > pageSize ? rows[pageSize - 1]!.message_id : "",
      };
    }),
  );
}
