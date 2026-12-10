import { isSqlite, rowLock } from "../store/storage-sql.ts";
import { seedRange } from "../store/range-seed.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { prepareRangeLegacy } from "./range-legacy.ts";
import type { RangeSourceStore } from "./range-source.ts";

/** Bootstrap ids and serialize with source commits without decoding historical payloads. */
export function prepareRangeClock(sql: SqlClient.SqlClient, store: RangeSourceStore, requested: string) {
  return Effect.gen(function* () {
    const [authorized] = yield* sql<{ id: string }>`SELECT id FROM threads WHERE id=${requested}
      AND owner_user_id=${store.owner} AND deleted_at IS NULL ${rowLock(sql, sql`FOR KEY SHARE`)}`;

    if (!authorized) return yield* Effect.fail(new ConnectError("Thread not found", Code.NotFound));
    const thread = authorized.id;

    // Source rows precede barriers/clocks. Deferred writers take global journal
    // -> range barrier -> clock, whose FK must never reacquire threads (even an
    // unchanged FK is rechecked after repeated updates). Bootstrap creates its
    // immutable FK anchor under the source lock, preserving deletion cascades.
    if (!isSqlite(sql))
      yield* sql`SELECT pg_advisory_xact_lock(hashtextextended('canopy.thread_ranges:' || ${thread},0))`;

    const clock = (yield* sql<{ epoch: string; head_seq: string; replay_floor_seq: string; legacy_ready: boolean }>`
      SELECT epoch,CAST(head_seq AS TEXT) AS head_seq,CAST(replay_floor_seq AS TEXT) AS replay_floor_seq,legacy_ready FROM thread_replication_clock
      WHERE thread_id=${thread} ${rowLock(sql)}`)[0];

    if (clock?.legacy_ready) return clock;

    if (!clock) {
      yield* sql`INSERT INTO thread_replication_sources(thread_id) VALUES(${thread}) ON CONFLICT DO NOTHING`;
      yield* sql`INSERT INTO thread_replication_clock(thread_id,owner_user_id)
        VALUES(${thread},${store.owner})`;
    }

    yield* prepareRangeLegacy(sql, thread);

    if (!clock) yield* seedRange(sql, thread);

    return (yield* sql<{
      epoch: string;
      head_seq: string;
      replay_floor_seq: string;
    }>`SELECT epoch,CAST(head_seq AS TEXT) AS head_seq,CAST(replay_floor_seq AS TEXT) AS replay_floor_seq FROM thread_replication_clock
      WHERE thread_id=${thread} ${rowLock(sql)}`)[0]!;
  });
}
