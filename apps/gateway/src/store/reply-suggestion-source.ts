import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";

export function replySuggestionSource(threadId: string, itemId: string, owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{ content: JsonValue }>`SELECT i.content FROM thread_items i
        JOIN turns u ON u.id=i.turn_id AND u.thread_id=i.thread_id
        JOIN threads t ON t.id=i.thread_id
        LEFT JOIN thread_events answer_start ON answer_start.thread_id=i.thread_id AND answer_start.seq=i.first_seq
        WHERE i.thread_id=${threadId} AND i.item_id=${itemId}
          AND t.owner_user_id=${owner}
          AND i.parent_item_id IS NULL AND i.type='agent_message' AND i.status='completed'
          AND u.status='completed' AND u.rewind_id IS NULL AND u.withdrawn IS NULL
          AND NOT EXISTS (SELECT 1 FROM turns newer WHERE newer.thread_id=t.id
            AND coalesce(newer.withdrawn,'') NOT IN ('consumed','steered')
            AND newer.rewind_id IS NULL AND (newer.ordinal>u.ordinal OR newer.status IN ('queued','running')))
          AND NOT EXISTS (SELECT 1 FROM thread_items newer WHERE newer.thread_id=t.id
            AND newer.turn_id=u.id AND newer.parent_item_id IS NULL
            AND newer.type='agent_message' AND newer.first_seq>i.first_seq)
          AND NOT EXISTS (SELECT 1 FROM thread_items newer JOIN turns source ON source.id=newer.turn_id
            WHERE newer.thread_id=t.id AND source.rewind_id IS NULL AND newer.parent_item_id IS NULL
              AND newer.type='user_message' AND newer.first_seq>i.first_seq)
          AND NOT EXISTS (SELECT 1 FROM turn_steers s JOIN turns source ON source.id=s.turn_id
            WHERE s.thread_id=t.id AND source.rewind_id IS NULL
              AND (s.status IN ('pending','accepted') OR s.delivered_seq>i.first_seq
                OR coalesce(CAST(s.input->>'admittedAfterSeq' AS BIGINT)>=i.first_seq,
                  s.created_at>=coalesce(answer_start.recorded_at,u.completed_at))))`.pipe(
      Effect.map(jsonRows(sql, "content")),
    );
  });
}
