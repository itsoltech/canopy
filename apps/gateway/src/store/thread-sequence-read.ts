import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily } from "../diagnostics/query-context.ts";
import { readWatchRevisions } from "./thread-watch-revision.ts";

export function movedThreadHistory(threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{
      history: Uint8Array;
    }>`SELECT history FROM computer_moved_threads WHERE thread_id = ${threadId}`;
  });
}

export function watchRevisions(owner: string, ids: readonly string[], after: bigint) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* readWatchRevisions(sql, owner, ids, after).pipe(queryFamily("watch.revision"));
  });
}

export function sequenceQuery<A extends object>(text: string, params: unknown[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.unsafe<A>(text, params);
  }).pipe(queryFamily("thread.read"));
}

export function threadSequenceClock(threadId: string, owner: string) {
  return sequenceQuery<{ epoch: string; head: string; floor: string }>(
    `SELECT c.epoch,CAST(c.head_seq AS text) AS head,CAST(c.replay_floor_seq AS text) AS floor FROM thread_replication_clock c
    JOIN threads t ON t.id=c.thread_id WHERE c.thread_id=$1 AND t.owner_user_id=$2 AND t.deleted_at IS NULL`,
    [threadId, owner],
  ).pipe(Effect.map((rows) => rows[0]));
}
