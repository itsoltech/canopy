import { databaseNow, rowLock } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { createHash } from "node:crypto";
import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { ItemSchema, ThreadEventSchema, type GalleryImage, type Item } from "@canopy/contracts";
import { itemType } from "@canopy/domain";
import type { LocalMarkdownImage } from "@canopy/domain/markdown-images";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { CallSource } from "./agent-bus-types.ts";
import { Invalid } from "./store.ts";

export interface ImageMessageSource {
  readonly itemId: string;
  readonly textHash: string;
  readonly references: readonly LocalMarkdownImage[];
}

export const imageTextHash = (text: string) => createHash("sha256").update(text).digest("hex");

export function readImageMessage(sql: SqlClient.SqlClient, source: CallSource, itemId: string, hash?: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ content: JsonValue }>`SELECT content FROM thread_items
      WHERE thread_id=${source.threadId} AND turn_id=${source.turnId}
        AND item_id=${itemId} AND type='agent_message' AND status='completed' ${rowLock(sql)}`.pipe(
      Effect.map(jsonRows(sql, "content")),
    );

    const item = rows[0] ? fromJson(ItemSchema, rows[0].content) : undefined;

    if (item?.content.case !== "agentMessage" || (hash && imageTextHash(item.content.value.text) !== hash))
      return yield* Effect.fail(new Invalid("This message changed or is unavailable. Send the images again."));

    return item;
  });
}

export function imageMessageItem(
  sql: SqlClient.SqlClient,
  source: CallSource,
  manifest: ImageMessageSource,
  images: GalleryImage[],
  error = "",
) {
  return Effect.gen(function* () {
    const item = yield* readImageMessage(sql, source, manifest.itemId, manifest.textHash);

    if (item.content.case !== "agentMessage") return yield* Effect.fail(new Invalid("Message unavailable."));
    item.content.value.images = images;
    item.content.value.imageError = error;

    return item;
  });
}

/** Called while holding the thread row; update only this item, preserving its first sequence. */
export function writeMediaItem(sql: SqlClient.SqlClient, source: CallSource, item: Item) {
  return Effect.gen(function* () {
    const locked = yield* sql<{
      last_seq: string;
    }>`SELECT CAST(last_seq AS TEXT) AS last_seq FROM threads WHERE id=${source.threadId}`;

    const seq = BigInt(locked[0]!.last_seq) + 1n;

    const event = create(ThreadEventSchema, {
      eventId: Bun.randomUUIDv7(),
      threadId: source.threadId,
      turnId: source.turnId,
      occurredAt: timestampNow(),
      body: { case: "itemCompleted", value: { item } },
    });

    yield* sql`INSERT INTO thread_events(thread_id,seq,event_id,origin,turn_id,kind,item_id,payload,occurred_at)
      VALUES (${source.threadId},${seq},${event.eventId},'gateway',${source.turnId},
        'item_completed',${item.itemId},${JSON.stringify(toJson(ThreadEventSchema, event))},${databaseNow(sql)})`;
    yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES (${source.threadId},${item.itemId},${source.turnId},
        ${itemType(item)},'completed',
        ${JSON.stringify(toJson(ItemSchema, item))},${seq},${seq})
      ON CONFLICT (thread_id,item_id) DO UPDATE SET content=excluded.content,last_seq=excluded.last_seq`;
    yield* sql`UPDATE threads SET last_seq=${seq} WHERE id=${source.threadId}`;

    return { seq, event };
  });
}
