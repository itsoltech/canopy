import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

// A full JSON string or the tail of a data URI. Match only canonical base64
// with an image signature, keeping the prefix and all surrounding bytes intact.
const image = /[",]((?:iVBORw0KGg[opqr]|\/9j\/|UklGR|R0lGOD)[A-Za-z0-9+/]{1024,}={0,2})(?=")/g;

function retainImage(sql: SqlClient.SqlClient, thread: string, hash: string, bytes: Uint8Array) {
  return Effect.gen(function* () {
    // Attachment-only evidence protects history without granting preview access.
    const [match] = yield* sql<{ retained: boolean }>`SELECT p.sha256 IS NOT NULL AS retained
      FROM blobs b LEFT JOIN thread_blobs p ON p.sha256=b.sha256 AND p.thread_id=${thread}
        AND (p.verified OR p.retained_history)
      WHERE b.sha256=${hash} AND b.size_bytes=${bytes.length} AND b.data=${bytes}
        AND (p.sha256 IS NOT NULL OR EXISTS(
          SELECT 1 FROM attachments a JOIN threads t ON t.id=a.thread_id AND t.owner_user_id=a.owner_user_id
          WHERE a.thread_id=${thread} AND a.sha256=b.sha256))`;

    if (!match) return false;

    if (!match.retained)
      yield* sql`INSERT INTO thread_blobs(thread_id,sha256,retained_history) VALUES(${thread},${hash},true)
        ON CONFLICT(thread_id,sha256) DO UPDATE SET retained_history=true`;

    return true;
  });
}

function extractImages(sql: SqlClient.SqlClient, thread: string, raw: string) {
  return Effect.gen(function* () {
    const refs: [number, string][] = [];
    let previous = 0;
    let text = "";
    let inspected = 0;

    for (const match of raw.matchAll(image)) {
      if (++inspected > 64) break;
      const encoded = match[1]!;
      const data = Buffer.from(encoded, "base64");

      if (data.toString("base64") !== encoded) continue;

      if (encoded.startsWith("UklGR") && data.toString("ascii", 8, 12) !== "WEBP") continue;
      const hash = createHash("sha256").update(data).digest("hex");

      if (!(yield* retainImage(sql, thread, hash, data))) continue;
      const start = match.index + 1;
      text += raw.slice(previous, start);
      refs.push([text.length, hash]);
      previous = start + encoded.length;
    }

    return { text: text + raw.slice(previous), images: refs.length ? JSON.stringify(refs) : null };
  });
}

// The caller owns BEGIN IMMEDIATE. Even the verification uses the production
// read path before the writer may commit the row and its checkpoint.
export function storeEventSource(sql: SqlClient.SqlClient, thread: string, seq: bigint) {
  return Effect.gen(function* () {
    const [row] = yield* sql<{ raw: string }>`SELECT raw FROM thread_events
      WHERE thread_id=${thread} AND seq=${seq} AND raw IS NOT NULL AND kind<>'notice'`;

    if (!row) return;

    const { text, images } = yield* extractImages(sql, thread, row.raw);
    const bytes = Buffer.from(text);

    const stored = yield* sql`WITH candidate AS MATERIALIZED (SELECT canopy_pack(${bytes}) AS packed)
      UPDATE thread_events SET raw_storage=coalesce(packed,${bytes}),
        raw_bytes=CASE WHEN packed IS NOT NULL THEN ${bytes.length} END,raw_images=${images},raw=NULL
      FROM candidate WHERE thread_id=${thread} AND seq=${seq}
        AND (packed IS NOT NULL OR ${images !== null}) RETURNING 1`;

    if (!stored.length) return;

    const verified = yield* sql`SELECT 1 FROM thread_event_storage
      WHERE thread_id=${thread} AND seq=${seq} AND raw=${row.raw}`;

    if (!verified.length) return yield* Effect.fail(new Error("Stored event did not round-trip"));
  });
}
