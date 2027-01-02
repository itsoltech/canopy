import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily } from "../diagnostics/query-context.ts";
import { lockedOwnerModule } from "../store/module-access.ts";
import { databaseNow, isSqlite, secondsFromNow } from "../store/storage-sql.ts";
import { storeEventSource } from "./event-storage.ts";

const PAGE = 128;
const BUDGET = 512 * 1024;
const MAX_RECORD = 32 * 1024 * 1024;

interface Cursor {
  thread_id: string;
  event_seq: string | null;
  content_after: string | null;
  journal_epoch: string | null;
  journal_seq: string;
}

interface Entry {
  id: string;
  key: string;
  seq: string;
  bytes: number | null;
  payload_size?: number | null;
}

function candidates(sql: SqlClient.SqlClient, cursor: Cursor) {
  const thread = cursor.thread_id;

  if (cursor.content_after !== null)
    return sql<Entry>`SELECT CAST(rowid AS TEXT) AS id,sha256 AS key,'0' AS seq,
        CASE WHEN original_bytes IS NULL THEN length(data) END AS bytes
      FROM thread_replication_content WHERE thread_id=${thread} AND sha256>${cursor.content_after}
      ORDER BY sha256 LIMIT ${PAGE}`;

  if (cursor.journal_epoch !== null)
    return sql<Entry>`SELECT CAST(rowid AS TEXT) AS id,epoch AS key,CAST(seq AS TEXT) AS seq,
        CASE WHEN original_bytes IS NULL THEN length(payload) END AS bytes
      FROM thread_replication_journal WHERE thread_id=${thread}
        AND (epoch,seq)>(${cursor.journal_epoch},${BigInt(cursor.journal_seq)})
      ORDER BY epoch,thread_replication_journal.seq LIMIT ${PAGE}`;

  return sql<Entry>`SELECT CAST(rowid AS TEXT) AS id,'' AS key,CAST(seq AS TEXT) AS seq,
      CASE WHEN kind<>'notice' THEN octet_length(raw) END AS bytes,
      CASE WHEN kind IN ('item_started','item_delta','item_completed') AND payload_storage IS NULL
        THEN octet_length(payload) END AS payload_size
    FROM thread_events WHERE thread_id=${thread} AND seq>${BigInt(cursor.event_seq!)}
    ORDER BY thread_events.seq LIMIT ${PAGE}`;
}

// Rowids are local to this transaction. Only stable primary keys go into the checkpoint.
function packReplication(sql: SqlClient.SqlClient, content: boolean, ids: bigint[]) {
  const table = content ? sql`thread_replication_content` : sql`thread_replication_journal`;
  const field = content ? sql`data` : sql`payload`;

  return sql`WITH candidates AS MATERIALIZED (
    SELECT rowid AS id,canopy_pack(${field}) AS packed FROM ${table}
    WHERE rowid IN ${sql.in(ids)} AND original_bytes IS NULL)
    UPDATE ${table} SET original_bytes=length(${field}),${field}=packed FROM candidates
    WHERE ${table}.rowid=candidates.id AND packed IS NOT NULL
      AND canopy_unpack(packed,length(${field}))=${field}`;
}

// Pack the original UTF-8 bytes in SQLite. A JSON parse/stringify round trip
// could change whitespace, decimal tokens or integers outside the safe range.
function packEventPayloads(sql: SqlClient.SqlClient, ids: bigint[]) {
  return sql`WITH candidates AS MATERIALIZED (
    SELECT rowid AS id,canopy_pack(CAST(payload AS BLOB)) AS packed FROM thread_events
    WHERE rowid IN ${sql.in(ids)} AND payload_storage IS NULL)
    UPDATE thread_events SET payload_storage=packed,payload_bytes=octet_length(payload),payload='{}'
    FROM candidates WHERE thread_events.rowid=candidates.id AND packed IS NOT NULL
      AND canopy_unpack(packed,octet_length(payload))=CAST(payload AS BLOB)`;
}

function packableSize(bytes: number | null | undefined) {
  return bytes && bytes >= 1024 && bytes <= MAX_RECORD ? bytes : 0;
}

function compactPage(sql: SqlClient.SqlClient, cursor: Cursor) {
  return Effect.gen(function* () {
    const rows = yield* candidates(sql, cursor);
    const content = cursor.content_after !== null;
    const journal = !content && cursor.journal_epoch !== null;
    const ids: bigint[] = [];
    let scanned = 0;
    let bytes = 0;

    for (const row of rows) {
      const source = packableSize(row.bytes);
      const payload = packableSize(row.payload_size);
      const size = source + payload;

      // Allow one oversized row on its own. Leave exceptionally large legacy values untouched.
      if (size) {
        if (bytes && bytes + size > BUDGET) break;
        bytes += size;

        if (content || journal || payload) ids.push(BigInt(row.id));

        if (!content && !journal && source) yield* storeEventSource(sql, cursor.thread_id, BigInt(row.seq));
      }

      scanned++;
    }

    if (ids.length) {
      if (content || journal) yield* packReplication(sql, content, ids);
      else yield* packEventPayloads(sql, ids);
    }

    const last = scanned === rows.length && rows.length < PAGE ? undefined : rows[scanned - 1];
    let eventSeq = cursor.event_seq;
    let contentAfter = cursor.content_after;
    let epoch = cursor.journal_epoch;
    let journalSeq = cursor.journal_seq;

    if (content) contentAfter = last?.key ?? null;
    else if (journal) {
      epoch = last?.key ?? null;
      journalSeq = last?.seq ?? "0";
    } else eventSeq = last?.seq ?? null;

    if (eventSeq === null && contentAfter === null && epoch === null)
      yield* sql`DELETE FROM thread_storage_compaction WHERE thread_id=${cursor.thread_id}`;
    else
      yield* sql`UPDATE thread_storage_compaction SET ready_at=${databaseNow(sql)},
        event_seq=${eventSeq === null ? null : BigInt(eventSeq)},content_after=${contentAfter},
        journal_epoch=${epoch},journal_seq=${BigInt(journalSeq)} WHERE thread_id=${cursor.thread_id}`;
  });
}

/** Separate from retention: no other maintenance work or active ingest shares this write batch. */
export function compactStorage(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return false;

    const ready = sql<Cursor>`SELECT c.thread_id,CAST(c.event_seq AS TEXT) AS event_seq,c.content_after,
      c.journal_epoch,CAST(c.journal_seq AS TEXT) AS journal_seq FROM thread_storage_compaction c
      CROSS JOIN threads t ON t.id=c.thread_id WHERE t.owner_user_id=${owner}
      AND t.deleted_at IS NULL AND t.purged_at IS NULL AND c.ready_at<=${databaseNow(sql)}
      ORDER BY c.ready_at,c.thread_id LIMIT 1`;

    if (!(yield* ready).length) return false;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [cursor] = yield* ready;

        if (!cursor || !(yield* lockedOwnerModule(sql, owner, "threads"))) return false;

        // A failed conversion rolls back even its blob pins. Defer just this thread.
        return yield* sql.withTransaction(compactPage(sql, cursor)).pipe(
          Effect.as(true),
          Effect.catch(() =>
            Effect.gen(function* () {
              yield* sql`UPDATE thread_storage_compaction SET ready_at=${secondsFromNow(sql, 300)}
                WHERE thread_id=${cursor.thread_id}`;

              return "deferred" as const;
            }),
          ),
        );
      }),
    );
  }).pipe(queryFamily("retention.prune"));
}
