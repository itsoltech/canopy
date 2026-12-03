import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily } from "../diagnostics/query-context.ts";

/** Committed checkpoints of local threads and visible checkpoints of mirrored ones, by requested key. */
export function threadHeadRows(
  owner: string,
  requested: readonly { key: string; id: string; node?: string | undefined }[],
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const json = JSON.stringify(requested);

    const input = sql.onDialectOrElse({
      sqlite: () => sql`SELECT value->>'key' AS key,value->>'id' AS id,value->>'node' AS node FROM json_each(${json})`,
      orElse: () => sql`SELECT * FROM jsonb_to_recordset(${json}::jsonb) AS p(key text,id uuid,node text)`,
    });

    return yield* sql<{ key: string; epoch: string; seq: string }>`
      WITH requested AS (${input})
      SELECT p.key,coalesce(CAST(c.epoch AS text),'') AS epoch,CAST(coalesce(c.head_seq,0) AS text) AS seq FROM requested p
        JOIN threads t ON t.id=p.id LEFT JOIN thread_replication_clock c ON c.thread_id=t.id
        WHERE p.node IS NULL AND t.owner_user_id=${owner}
          AND t.deleted_at IS NULL AND t.status<>'archived'
      UNION ALL
      SELECT p.key,CAST(s.visible_epoch AS text) AS epoch,CAST(s.visible_applied_seq AS text) AS seq FROM requested p
        JOIN thread_range_state s ON s.thread_id=p.id AND substr(s.origin_node_id,1,16)=p.node
        JOIN computer_peers peer ON peer.node_id=s.origin_node_id AND peer.owner_user_id=s.owner_user_id
        WHERE s.owner_user_id=${owner} AND s.visible_epoch IS NOT NULL`;
  }).pipe(queryFamily("thread.read"));
}
