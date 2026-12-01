import { forkChain } from "../computers/range-seed.ts";
import { uuidSet } from "./storage-sql.ts";
import { MIRROR_CURSOR } from "@canopy/domain/thread-mirror";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

export interface MirrorSelection {
  interactionIds?: string[];
  itemIds: string[];
  turnIds: string[];
  noticeSeqs: string[];
}

/** Called inside the snapshot's repeatable-read transaction, on the existing owner journal. */
export function mirrorSelection(sql: SqlClient.SqlClient, owner: string, thread: string, cursor: string) {
  return Effect.gen(function* () {
    const match = MIRROR_CURSOR.exec(cursor);

    if (!match) return undefined;

    const clock = (yield* sql<{ epoch: string; revision: string }>`SELECT epoch,CAST(revision AS TEXT) AS revision
      FROM computer_thread_clock WHERE owner_user_id=${owner}`)[0];

    if (!clock || clock.epoch !== match[1] || BigInt(clock.revision) < BigInt(match[2]!)) return undefined;

    const retained = (yield* sql<{ count: string }>`SELECT CAST(count(*) AS TEXT) AS count FROM computer_thread_changes
      WHERE owner_user_id=${owner} AND revision>CAST(${match[2]!} AS BIGINT) AND revision<=CAST(${clock.revision} AS BIGINT)`)[0]!;

    if (BigInt(retained.count) !== BigInt(clock.revision) - BigInt(match[2]!)) return undefined;

    const inherited = yield* sql<{
      thread_id: string;
    }>`SELECT thread_id FROM (${forkChain(sql, thread)}) c WHERE level>0`;

    const sources = new Set(inherited.map((row) => row.thread_id));

    const changedSource = yield* sql`SELECT 1 FROM computer_thread_changes
      WHERE owner_user_id=${owner} AND revision>CAST(${match[2]!} AS BIGINT) AND revision<=CAST(${clock.revision} AS BIGINT)
        AND entity_kind IS DISTINCT FROM 'thread_controls' AND thread_id IN (${uuidSet(sql, [...sources])}) LIMIT 1`;

    if (changedSource.length) return undefined;
    const moved = yield* sql`SELECT thread_id FROM computer_moved_threads WHERE thread_id=${thread}`;

    if (moved.length) return undefined;

    // These turns join mutable source records outside their own journal keys.
    const sourced = yield* sql`SELECT id FROM turns WHERE thread_id IN (${uuidSet(sql, [thread, ...sources])}) AND
      (agent_call_id IS NOT NULL OR interaction_request_id IS NOT NULL OR schedule_id IS NOT NULL
        OR bot_call_id IS NOT NULL OR trigger='background_task') LIMIT 1`;

    if (sourced.length) return undefined;

    const own = yield* sql<{ entity_kind: string | null; entity_id: string | null }>`
      SELECT DISTINCT entity_kind,entity_id FROM computer_thread_changes
      WHERE owner_user_id=${owner} AND thread_id=${thread}
        AND revision>CAST(${match[2]!} AS BIGINT) AND revision<=CAST(${clock.revision} AS BIGINT)`;

    if (own.some((c) => !c.entity_kind || c.entity_kind === "history_reset")) return undefined;

    const keys = (kind: string) => [
      ...new Set(own.flatMap((c) => (c.entity_kind === kind && c.entity_id ? [c.entity_id] : []))),
    ];

    return {
      itemIds: keys("thread_items"),
      turnIds: keys("turns"),
      noticeSeqs: keys("thread_events"),
    } satisfies MirrorSelection;
  });
}
