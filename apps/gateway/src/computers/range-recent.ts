import { toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

/** Preserve immutable revisions and tombstones independently of the latest-entity projection. */
export function writeRecentRange(sql: SqlClient.SqlClient, owner: string, node: string, batch: ui.ThreadSyncBatch) {
  return Effect.gen(function* () {
    const [first, ...rest] = batch.records.map((record) => ({
      owner_user_id: owner,
      origin_node_id: node,
      thread_id: batch.threadId,
      epoch: batch.epoch,
      seq: record.seq.toString(),
      payload: toBinary(ui.ThreadSyncRecordSchema, record),
    }));

    if (first)
      yield* sql`INSERT INTO thread_mirror_recent_ranges ${sql.insert([first, ...rest])} ON CONFLICT DO NOTHING`;

    // At most 256 records / 256 KiB per retained epoch. Keep the previous visible
    // epoch during a rebuild, just like the normalized entity projection.
    yield* sql`WITH retained AS (
      SELECT epoch,seq,row_number() OVER(PARTITION BY epoch ORDER BY seq DESC) AS count,
        sum(octet_length(payload)) OVER(PARTITION BY epoch ORDER BY seq DESC) AS bytes
      FROM thread_mirror_recent_ranges WHERE owner_user_id=${owner} AND origin_node_id=${node}
        AND thread_id=${batch.threadId}
    ) DELETE FROM thread_mirror_recent_ranges AS r
      WHERE r.owner_user_id=${owner} AND r.origin_node_id=${node} AND r.thread_id=${batch.threadId}
        AND (r.epoch,r.seq) IN (SELECT p.epoch,p.seq FROM retained p JOIN thread_range_state s ON s.owner_user_id=${owner}
        AND s.origin_node_id=${node} AND s.thread_id=${batch.threadId}
        WHERE p.count>256 OR p.bytes>262144 OR (p.epoch<>s.epoch AND p.epoch<>s.visible_epoch))`;
  });
}
