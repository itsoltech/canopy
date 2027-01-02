import { databaseNow, secondsFromNow, rowLock, isSqlite } from "../store/storage-sql.ts";
import { fromBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { contentHash, retainCurrentContent } from "../computers/range-leases.ts";

const BATCH = 256;
export const REPLICATION_REPLAY_RECORDS = 10_000;

function unindexedSeeds(sql: SqlClient.SqlClient, thread: Statement.Fragment) {
  // On the nullable side of a LEFT JOIN SQLite preserves the IS NOT NULL predicate that
  // selects the partial index. An existence probe can then skip reading seed payloads.
  if (isSqlite(sql))
    return sql`FROM (SELECT ${thread} AS thread_id) target
      LEFT JOIN thread_replication_seed_entities e ON e.thread_id=target.thread_id
      WHERE e.payload IS NOT NULL AND NOT e.content_indexed`;

  return sql`FROM thread_replication_seed_entities e WHERE e.thread_id=${thread}
    AND e.payload IS NOT NULL AND NOT e.content_indexed`;
}

/** Index pre-upgrade sealed references in bounded batches before any blob GC.
 * Pending projections have no issued hash; their eventual seal indexes it.
 */
const indexContent = (sql: SqlClient.SqlClient, thread: string) =>
  Effect.gen(function* () {
    const sqlite = isSqlite(sql);
    const ident = sqlite ? "rowid" : "ctid";
    const parameter = sqlite ? "$1" : "$1::tid";
    const lock = rowLock(sql, sql`FOR UPDATE SKIP LOCKED`);

    for (const table of ["thread_replication_journal", "thread_replication_seed_entities"] as const) {
      const source =
        table === "thread_replication_seed_entities"
          ? unindexedSeeds(sql, sql`${thread}`)
          : sql`FROM thread_replication_journal e WHERE e.thread_id=${thread}
            AND e.payload IS NOT NULL AND NOT e.content_indexed`;

      const payload =
        sqlite && table === "thread_replication_journal"
          ? sql`canopy_unpack(e.payload,e.original_bytes)`
          : sql`e.payload`;

      const rows = yield* sql<{ id: string; payload: Uint8Array }>`
        SELECT CAST(e.${sql.literal(ident)} AS text) AS id,${payload} AS payload ${source} LIMIT 64 ${lock}`;

      for (const row of rows) {
        // Malformed retained payloads still surface as DataLoss on replay. Do
        // not guess their references or collect content until they expire.
        let hash: string | null;
        let invalid = false;

        try {
          const record = fromBinary(ui.ThreadSyncRecordSchema, row.payload);
          hash = contentHash(record) ?? null;

          if (table === "thread_replication_journal" && hash) {
            const latest = yield* sql`SELECT 1 FROM thread_replication_journal j
              JOIN thread_replication_clock c ON c.thread_id=j.thread_id AND c.epoch=j.epoch
              JOIN thread_replication_content b ON b.thread_id=j.thread_id AND b.sha256=${hash}
              WHERE ${sqlite ? sql`j.rowid=${row.id}` : sql`j.ctid=${row.id}::tid`} AND NOT EXISTS(SELECT 1 FROM thread_replication_journal newer
                WHERE newer.thread_id=j.thread_id AND newer.epoch=j.epoch AND newer.kind=j.kind
                  AND newer.entity_id=j.entity_id AND newer.seq>j.seq)`;

            if (latest.length) yield* retainCurrentContent(sql, thread, [record]);
          }
        } catch {
          hash = null;
          invalid = true;
        }

        yield* sql.unsafe(
          `UPDATE ${table} SET content_sha256=$2,content_indexed=true,content_invalid=$3 WHERE ${ident}=${parameter}`,
          [row.id, hash, invalid],
        );
      }

      if (rows.length) return rows.length;
    }

    return 0;
  });

/** Called within the durable owner maintenance lease. Never wait while holding
 * a barrier in the opposite order from a deferred source journal transaction.
 */
export const pruneThreadReplication = (sql: SqlClient.SqlClient, owner: string) =>
  Effect.gen(function* () {
    const thread = (yield* sql<{ thread_id: string }>`SELECT c.thread_id FROM thread_replication_clock c
      JOIN threads t ON t.id=c.thread_id WHERE c.owner_user_id=${owner} AND t.purged_at IS NULL AND (
        c.head_seq-c.replay_floor_seq>${REPLICATION_REPLAY_RECORDS} OR
        EXISTS(SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=c.thread_id
          AND j.payload IS NOT NULL AND NOT j.content_indexed) OR
        EXISTS(SELECT 1 ${unindexedSeeds(sql, sql`c.thread_id`)}) OR
        EXISTS(SELECT 1 FROM thread_replication_snapshot_generations g WHERE g.thread_id=c.thread_id
          AND g.lease_until<=${databaseNow(sql)}) OR
        EXISTS(SELECT 1 FROM thread_replication_content b WHERE b.thread_id=c.thread_id
          AND b.last_referenced_at<${secondsFromNow(sql, -3600)}) OR
        EXISTS(SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=c.thread_id AND j.epoch<c.epoch) OR
        EXISTS(SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=c.thread_id AND j.epoch>c.epoch)
      )
      ORDER BY c.retention_checked_at,c.thread_id LIMIT 1`)[0]?.thread_id;

    if (!thread) return 0;

    if (!isSqlite(sql)) {
      for (const key of [
        "canopy.thread_mirror_journal",
        "canopy.thread_content." + thread,
        "canopy.thread_ranges:" + thread,
      ]) {
        const [lock] = yield* sql<{
          locked: boolean;
        }>`SELECT pg_try_advisory_xact_lock(hashtextextended(${key},0)) AS locked`;

        if (!lock?.locked) {
          yield* sql`UPDATE thread_replication_clock SET retention_checked_at=now() WHERE ctid IN
            (SELECT ctid FROM thread_replication_clock WHERE thread_id=${thread} FOR UPDATE SKIP LOCKED)`;

          return 1;
        }
      }
    }

    const key = isSqlite(sql) ? sql`rowid` : sql`ctid`;

    const clock = (yield* sql<{
      epoch: string;
      head: string;
      floor: string;
    }>`SELECT epoch,CAST(head_seq AS text) AS head,
      CAST(replay_floor_seq AS text) AS floor FROM thread_replication_clock
      WHERE thread_id=${thread} AND owner_user_id=${owner} ${rowLock(sql, sql`FOR UPDATE`)}`)[0];

    if (!clock) return 0;

    let touched = (yield* sql`DELETE FROM thread_replication_content_leases WHERE ${key} IN (
      SELECT ${key} FROM thread_replication_content_leases WHERE thread_id=${thread}
      AND lease_until<=${databaseNow(sql)} LIMIT ${BATCH}) RETURNING 1`).length;

    touched += (yield* sql`DELETE FROM thread_replication_snapshot_generations WHERE ${key} IN (
      SELECT ${key} FROM thread_replication_snapshot_generations WHERE thread_id=${thread}
      AND lease_until<=${databaseNow(sql)} AND NOT EXISTS(SELECT 1 FROM thread_replication_content_leases l
        WHERE l.thread_id=thread_replication_snapshot_generations.thread_id
          AND l.generation=thread_replication_snapshot_generations.generation)
      LIMIT ${BATCH}) RETURNING 1`).length;

    touched += yield* indexContent(sql, thread);
    // Two index ranges skip the retained epoch even when there are no obsolete rows.
    touched += (yield* sql`DELETE FROM thread_replication_journal WHERE ${key} IN (
      SELECT ${key} FROM thread_replication_journal WHERE thread_id=${thread} AND epoch<${clock.epoch}
      UNION ALL SELECT ${key} FROM thread_replication_journal WHERE thread_id=${thread} AND epoch>${clock.epoch}
      LIMIT ${BATCH}) RETURNING 1`).length;

    const retained = (yield* sql<{ applied: string | null }>`SELECT CAST(min(applied_seq) AS text) AS applied
      FROM thread_replication_snapshot_generations WHERE thread_id=${thread} AND epoch=${clock.epoch}
      AND kind='range' AND lease_until>${databaseNow(sql)}`)[0]?.applied;

    const ceiling = BigInt(clock.head) - BigInt(REPLICATION_REPLAY_RECORDS);

    const limit =
      retained === null || retained === undefined ? ceiling : BigInt(retained) < ceiling ? BigInt(retained) : ceiling;

    // Pending rows are unpublished invalidations with no issued journal hash.
    // Readers behind the new floor rebuild from source; active ranges cap it above.
    const rows = yield* sql<{
      seq: string;
      expired: boolean;
    }>`SELECT CAST(seq AS text) AS seq,(created_at<${secondsFromNow(sql, -3600)} AND (payload IS NULL OR content_indexed)) AS expired
      FROM thread_replication_journal WHERE thread_id=${thread} AND epoch=${clock.epoch}
      AND seq>${BigInt(clock.floor)} AND seq<=${limit} ORDER BY thread_replication_journal.seq LIMIT ${BATCH}`;

    let floor = BigInt(clock.floor);

    for (const row of rows) {
      if (!row.expired || BigInt(row.seq) !== floor + 1n) break;
      floor++;
    }

    if (floor > BigInt(clock.floor)) {
      touched += (yield* sql`DELETE FROM thread_replication_journal WHERE thread_id=${thread}
        AND epoch=${clock.epoch} AND seq>${BigInt(clock.floor)} AND seq<=${floor} RETURNING 1`).length;
      yield* sql`UPDATE thread_replication_clock SET replay_floor_seq=${floor} WHERE thread_id=${thread}`;
    }

    touched += (yield* sql`DELETE FROM thread_replication_content AS c WHERE c.${key} IN (
      SELECT b.${key} FROM thread_replication_content b WHERE b.thread_id=${thread}
        AND b.last_referenced_at<${secondsFromNow(sql, -3600)}
        AND NOT EXISTS(SELECT 1 FROM thread_replication_entity_content e WHERE e.thread_id=b.thread_id
          AND e.sha256=b.sha256)
        AND NOT EXISTS(SELECT 1 FROM thread_replication_content_leases l WHERE l.thread_id=b.thread_id
          AND l.sha256=b.sha256 AND l.lease_until>${databaseNow(sql)})
        AND NOT EXISTS(SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=b.thread_id
          AND j.content_sha256=b.sha256)
        AND NOT EXISTS(SELECT 1 FROM thread_replication_seed_entities e WHERE e.thread_id=b.thread_id
          AND e.content_sha256=b.sha256)
        AND NOT EXISTS(SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=${thread}
          AND j.payload IS NOT NULL AND NOT j.content_indexed)
        AND NOT EXISTS(SELECT 1 FROM thread_replication_journal j WHERE j.thread_id=${thread}
          AND j.content_invalid)
        AND NOT EXISTS(SELECT 1 ${unindexedSeeds(sql, sql`${thread}`)})
        AND NOT EXISTS(SELECT 1 FROM thread_replication_seed_entities e WHERE e.thread_id=${thread}
          AND e.content_invalid)
      LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE OF b SKIP LOCKED`)}) RETURNING 1`).length;
    yield* sql`UPDATE thread_replication_clock SET retention_checked_at=${databaseNow(sql)} WHERE thread_id=${thread}`;

    const pending = (yield* sql`SELECT 1 FROM thread_replication_clock WHERE owner_user_id=${owner}
      AND retention_checked_at<${secondsFromNow(sql, -60)} AND thread_id<>${thread} LIMIT 1`).length;

    return touched || pending;
  });
