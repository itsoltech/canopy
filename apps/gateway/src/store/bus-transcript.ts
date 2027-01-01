import { createHash } from "node:crypto";
import type { JsonValue } from "@bufbuild/protobuf";
import { isJsonObject } from "@canopy/domain/json";
import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { TRANSCRIPT_PREVIEW_LIMIT, truncateJson } from "./agent-bus-types.ts";
import type { BusMessage } from "./bus-messages.ts";
import { Invalid } from "./errors.ts";
import { utf8Prefix } from "./provider-history-summary.ts";

interface TranscriptItem {
  item_id: string;
  type: string;
  content: Record<string, JsonValue>;
  first_seq: string;
  last_seq: string;
}

function messageText(row: TranscriptItem) {
  if (row.type !== "user_message" && row.type !== "agent_message") return;
  const key = row.type === "user_message" ? "userMessage" : "agentMessage";
  const message = row.content[key];

  return isJsonObject(message) && Predicate.isString(message["text"]) ? { key, text: message["text"] } : undefined;
}

// first_seq gives an indexed lookup. Bind the offset to this exact item revision, even if a
// provider reuses an id or finishes streaming between pages. Access still comes from read_thread.
export function messageCursor(
  threadId: string,
  row: Pick<TranscriptItem, "item_id" | "first_seq" | "last_seq">,
  offset = 0,
) {
  const digest = createHash("sha256")
    .update(JSON.stringify([threadId, row.item_id, row.first_seq, row.last_seq, offset]))
    .digest("base64url");

  return `${row.first_seq}.${offset}.${digest}`;
}

/** Preserve exact SQLite and PostgreSQL sequences outside the JSON safe integer range. */
export function transcriptSequence(seq: string) {
  const number = Number(seq);

  return Number.isSafeInteger(number) ? number : seq;
}

export function previewEntries(threadId: string, rows: readonly TranscriptItem[]) {
  const entries: JsonValue[] = [];
  let remaining = 64 * 1024 - 1;

  for (const row of rows) {
    const { itemId: _id, status: _status, ...content } = row.content;
    const message = messageText(row);

    const header = {
      seq: transcriptSequence(row.last_seq),
      type: row.type,
      ...(message &&
        message.text.length > TRANSCRIPT_PREVIEW_LIMIT && {
          truncated: true,
          message_cursor: messageCursor(threadId, row),
          read_more:
            "Call read_thread with this message_cursor for the full text from the start. Keep the same thread_id and pass each next_cursor as message_cursor until null.",
        }),
    };

    const entry = { ...header, ...truncateJson(content) };
    const size = Buffer.byteLength(JSON.stringify(entry)) + 1;

    if (size > remaining) {
      // Always advance over a single item with oversized metadata, retaining its message preview.
      if (!entries.length)
        entries.push({
          ...header,
          metadata_omitted: true,
          ...(message && { [message.key]: truncateJson({ text: message.text }) }),
        });
      break;
    }

    remaining -= size;
    entries.push(entry);
  }

  return entries;
}

// A single send_message prompt can expand to 600,000 bytes when JSON-escaped. Only
// include whole messages since the caller's receipt withdraws them from its queue.
export function transcriptMessages(observed: readonly BusMessage[]) {
  const messages: JsonValue[] = [];
  let remaining = 640 * 1024;

  for (const message of observed) {
    remaining -= Buffer.byteLength(JSON.stringify(message)) + 1;

    if (remaining < 0) break;
    messages.push({ ...message });
  }

  return {
    messages,
    ...(observed.length > messages.length && { messages_pending: observed.length - messages.length }),
  };
}

export function readMessagePage(sql: SqlClient.SqlClient, threadId: string, cursor: string) {
  return Effect.gen(function* () {
    const match = /^(\d{1,19})\.(\d{1,10})\.[\w-]{43}$/.exec(cursor);

    if (!match || BigInt(match[1]!) > 9223372036854775807n)
      return yield* Effect.fail(new Invalid("Invalid message_cursor."));
    const offset = Number(match[2]);

    const rows = yield* sql<TranscriptItem>`
      SELECT i.item_id, i.type, i.content, CAST(i.first_seq AS TEXT) AS first_seq, CAST(i.last_seq AS TEXT) AS last_seq
      FROM thread_items i LEFT JOIN turns u ON u.id = i.turn_id
      WHERE i.thread_id = ${threadId} AND i.first_seq = ${match[1]!} AND u.rewind_id IS NULL
        AND i.type IN ('user_message', 'agent_message')`.pipe(Effect.map(jsonRows(sql, "content")));

    const row = rows.find((item) => messageCursor(threadId, item, offset) === cursor);
    const message = row && messageText(row);

    if (!row || !message || offset >= message.text.length || /[\uDC00-\uDFFF]/.test(message.text[offset]!))
      return yield* Effect.fail(new Invalid("Message unavailable or changed. Read the transcript again."));

    const text = utf8Prefix(message.text.slice(offset), 8192);
    const end = offset + text.length;

    return { text, next_cursor: end < message.text.length ? messageCursor(threadId, row, end) : null };
  });
}
