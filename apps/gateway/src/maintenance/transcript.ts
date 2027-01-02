import { databaseNow, secondsFromNow, rowLock, isSqlite, threadEventPayloads } from "../store/storage-sql.ts";
import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { compactEventRaw } from "../store/transcript-raw.ts";

const BATCH = 256;
const BYTE_BUDGET = 2 * 1024 * 1024;
const MAX_ROW_BYTES = 4 * 1024 * 1024;
const MAX_DETOASTS = 4;
const ITEM_KINDS = new Set(["item_started", "item_delta", "item_completed"]);

function transcriptCandidate(sql: SqlClient.SqlClient, owner: string, pass: "all" | "unvisited" | "visited") {
  const oldEnough = secondsFromNow(sql, -3600);

  // The scan stops at the first recent event. Checking beyond it can read the entire tail
  // and pick a thread that cannot advance its checkpoint.
  const hasWork = isSqlite(sql)
    ? sql`(SELECT e.recorded_at FROM thread_events e
          WHERE e.thread_id=t.id AND e.seq>coalesce(c.scanned_seq,0)
          ORDER BY e.seq LIMIT 1)<${oldEnough}`
    : sql`EXISTS (SELECT 1 FROM thread_events e
          WHERE e.thread_id=t.id AND e.seq>coalesce(c.scanned_seq,0) AND e.recorded_at<${oldEnough})`;

  return sql<{ id: string; scanned_seq: string }>`SELECT t.id,CAST(coalesce(c.scanned_seq,0) AS text) AS scanned_seq
      FROM threads t ${pass === "visited" ? sql`JOIN` : sql`LEFT JOIN`} thread_transcript_compaction c ON c.thread_id=t.id
      WHERE t.owner_user_id=${owner} AND t.purged_at IS NULL AND t.deleted_at IS NULL
        AND t.moved_to IS NULL AND t.rewind_pending_id IS NULL
        AND t.last_seq>coalesce(c.scanned_seq,0)
        AND ${pass === "unvisited" ? sql`c.thread_id IS NULL` : sql`(c.updated_at IS NULL OR c.updated_at<${secondsFromNow(sql, -60)})`}
        AND NOT EXISTS(SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.status IN ('queued','running'))
        AND NOT EXISTS(SELECT 1 FROM thread_items i WHERE i.thread_id=t.id AND i.status='in_progress')
        AND ${hasWork}
      ORDER BY ${pass === "unvisited" ? sql`t.id` : sql`c.updated_at NULLS FIRST,t.id`} LIMIT 1`;
}

/**
 * Bounded retrospective compaction. It never holds the thread row lock: ingestion only
 * appends immutable events, while the content advisory lock fences purge/delete.
 */
export const compactTranscript = (sql: SqlClient.SqlClient, owner: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      // For SQLite, NULLS FIRST is the disjoint set of threads without a checkpoint. Visit it in
      // owner/id index order so LIMIT stops before probing every thread's historical event pages.
      const sqlite = isSqlite(sql);
      const unvisited = sqlite ? (yield* transcriptCandidate(sql, owner, "unvisited"))[0] : undefined;
      const thread = unvisited ?? (yield* transcriptCandidate(sql, owner, sqlite ? "visited" : "all"))[0];

      if (!thread) return 0;

      if (!isSqlite(sql)) {
        const contentLock = (yield* sql<{ locked: boolean }>`SELECT pg_try_advisory_xact_lock(
      hashtextextended('canopy.thread_content.'||${thread.id},0)) AS locked`)[0];

        if (!contentLock?.locked) return 0;
      }

      if (
        !(yield* sql`SELECT 1 FROM threads WHERE id=${thread.id}
      AND purged_at IS NULL AND deleted_at IS NULL`).length
      )
        return 0;

      return yield* sql.withTransaction(scanTranscript(sql, thread.id, BigInt(thread.scanned_seq))).pipe(
        Effect.catchTag("SqlError", () =>
          sql.withTransaction(
            Effect.gen(function* () {
              // A slow/invalid old row must not roll back the owner's other retention work.
              yield* checkpoint(sql, thread.id, BigInt(thread.scanned_seq), false);

              return 1;
            }),
          ),
        ),
      );
    }),
  );

const checkpoint = (sql: SqlClient.SqlClient, threadId: string, scanned: bigint, progress = true) =>
  sql`INSERT INTO thread_transcript_compaction(thread_id,scanned_seq) VALUES(${threadId},${scanned})
    ON CONFLICT(thread_id) DO UPDATE SET
      scanned_seq=CASE WHEN ${progress} THEN excluded.scanned_seq ELSE thread_transcript_compaction.scanned_seq END,
      updated_at=${databaseNow(sql)}`;

const scanTranscript = (sql: SqlClient.SqlClient, threadId: string, initialSeq: bigint) =>
  Effect.gen(function* () {
    const sqlite = isSqlite(sql);

    const previousTimeout = sqlite
      ? undefined
      : (yield* sql<{ timeout: string }>`SELECT current_setting('statement_timeout') AS timeout`)[0];

    if (!sqlite) yield* sql`SET LOCAL statement_timeout='250ms'`;

    const rows = yield* sql<{
      seq: string;
      kind: string;
      recent: boolean;
      raw_bytes: number | null;
      payload_bytes: number;
      refs: boolean;
    }>`
      SELECT CAST(seq AS text) AS seq,kind,recorded_at>=${secondsFromNow(sql, -3600)} AS recent,
             ${sqlite ? sql`octet_length(raw) AS raw_bytes,coalesce(payload_bytes,octet_length(payload)) AS payload_bytes` : sql`pg_column_size(raw) AS raw_bytes,pg_column_size(payload) AS payload_bytes`},
             raw_payload_refs IS NOT NULL AS refs
      FROM thread_events
      WHERE thread_id=${threadId} AND seq>${initialSeq}
      ORDER BY thread_events.seq LIMIT ${BATCH}`;

    if (!rows.length) return 0;
    let compacted = 0;
    let scanned = initialSeq;
    let bytes = 0;
    const load = new Set<bigint>();
    let inspected = 0;

    for (const row of rows) {
      if (row.recent) break;

      if (!row.raw_bytes || row.refs || !ITEM_KINDS.has(row.kind)) {
        scanned = BigInt(row.seq);
        continue;
      }

      if (inspected >= MAX_DETOASTS) break;
      const previousSeq = scanned;
      scanned = BigInt(row.seq);
      const rowBytes = row.raw_bytes + row.payload_bytes;

      if (row.raw_bytes > MAX_ROW_BYTES || rowBytes > MAX_ROW_BYTES) continue;
      inspected++;

      const size = sqlite
        ? { bytes: rowBytes }
        : (yield* sql<{
            bytes: number;
          }>`SELECT octet_length(CAST(raw AS text))+octet_length(CAST(payload AS text)) AS bytes
        FROM thread_events WHERE thread_id=${threadId} AND seq=${row.seq}`)[0];

      if (!size || size.bytes > BYTE_BUDGET) continue;

      if (bytes + size.bytes > BYTE_BUDGET) {
        scanned = previousSeq;
        break;
      }

      bytes += size.bytes;
      load.add(BigInt(row.seq));
    }

    if (load.size) {
      const selected = yield* sql<{ seq: string; kind: string; payload: JsonValue; raw_text: string }>`
        SELECT CAST(seq AS text) AS seq,kind,payload,CAST(raw AS text) AS raw_text
        FROM ${threadEventPayloads(sql)}
        WHERE thread_id=${threadId} AND seq IN ${sql.in([...load])}`;

      for (const row of selected) {
        const result = compactEventRaw(row.kind, sqlite ? JSON.parse(String(row.payload)) : row.payload, row.raw_text);

        if (!result) continue;

        if (sqlite) {
          compacted += (yield* sql`WITH applied AS MATERIALIZED (
            SELECT canopy_apply_raw_refs(raw,payload,${result.refs}) AS value FROM thread_event_payloads
            WHERE thread_id=${threadId} AND seq=${row.seq} AND raw_payload_refs IS NULL)
            UPDATE thread_events SET raw=value->>'raw',raw_payload_refs=value->>'refs'
            FROM applied WHERE thread_id=${threadId} AND seq=${row.seq} AND value IS NOT NULL RETURNING 1`).length;
          continue;
        }

        compacted += (yield* sql`WITH candidate AS MATERIALIZED (
            SELECT thread_id,seq,raw,payload FROM thread_events
            WHERE thread_id=${threadId} AND seq=${row.seq} AND raw_payload_refs IS NULL ${rowLock(sql, sql`FOR UPDATE`)}
          ), applied AS (
            SELECT c.thread_id,c.seq,a.raw,a.refs FROM candidate c
            CROSS JOIN LATERAL thread_event_apply_raw_refs(c.raw,c.payload,${result.refs}::jsonb) a
          )
          UPDATE thread_events e SET raw=a.raw,raw_payload_refs=a.refs FROM applied a
          WHERE e.thread_id=a.thread_id AND e.seq=a.seq AND a.refs IS NOT NULL RETURNING e.seq`).length;
      }
    }

    yield* checkpoint(sql, threadId, scanned);

    if (!sqlite) yield* sql`SELECT set_config('statement_timeout',${previousTimeout?.timeout ?? "0"},true)`;

    return Math.max(1, compacted);
  });
