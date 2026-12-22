import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { advisorReportOnlyWhere } from "./advisor-tool-policy.ts";
import { LOCAL_START_SOURCE } from "./thread-starts.ts";

export interface BusMessage {
  call_id: string;
  thread_id: string;
  turn_id: string | null;
  text: string;
  sent_at: string;
}

export const waitDeadline = (sql: SqlClient.SqlClient) =>
  isSqlite(sql)
    ? sql`canopy_timestamp_add(c.created_at,1000 * coalesce(c.arguments->>'timeout_seconds',120))`
    : sql`c.created_at + coalesce((c.arguments->>'timeout_seconds')::int,120) * interval '1 second'`;

/** A wait claims messages before delivery; its persisted deadline also bounds recovery after a restart. */
export const waitingForMessage = (sql: SqlClient.SqlClient, recipient: string, turnId: string, sender: string) =>
  sql`SELECT c.id FROM agent_bus_calls c JOIN turns u ON u.id=c.source_turn_id
    WHERE c.source_thread_id = ${recipient} AND c.source_turn_id = ${turnId}
    AND NOT ${advisorReportOnlyWhere(sql)}
    AND c.tool = 'wait_threads' AND c.status = 'requested' AND ${isSqlite(sql) ? sql`canopy_json_has(c.arguments->'thread_ids',${sender})` : sql`c.arguments->'thread_ids' ? ${sender}`}
    AND ${waitDeadline(sql)} > ${databaseNow(sql)} LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));

/** Only unentered text can be recalled. Files require worker delivery even when the recipient reads the text. */
const unentered = `c.arguments->'files' IS NULL AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.agent_call_id = c.id AND s.status = 'delivered')
  AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.id = c.target_turn_id AND
    (u.status <> 'queued' OR EXISTS (SELECT 1 FROM worker_commands w WHERE w.turn_id = u.id
      AND w.kind = 'startTurn' AND w.status IN ('pending', 'delivered', 'completed'))))`;

export const pendingMessages = (
  sql: SqlClient.SqlClient,
  recipient: string,
  senders: readonly string[],
  scope: "tree" | "wait" = "tree",
) =>
  sql<BusMessage>`SELECT c.id AS call_id, c.source_thread_id AS thread_id, c.source_turn_id AS turn_id,
       c.arguments->>'prompt' AS text, ${isSqlite(sql) ? sql`substr(c.created_at,1,23)||'Z'` : sql`to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`} AS sent_at
     FROM agent_bus_calls c JOIN threads t ON t.id = c.source_thread_id
     JOIN threads r ON r.id = c.target_thread_id AND r.owner_user_id = t.owner_user_id AND r.memory_audience = t.memory_audience
     WHERE c.tool = 'send_message' AND c.status = 'completed' AND c.message_consumed IS NULL
       AND c.target_thread_id = ${recipient} AND c.source_thread_id IN (${uuidSet(sql, senders)})
       AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.id=c.source_turn_id AND u.rewind_id IS NOT NULL)
       AND t.id <> r.id AND (t.root_thread_id = r.root_thread_id
         ${scope === "wait" ? sql`OR (${sql.literal(LOCAL_START_SOURCE)}) = r.id` : sql``})
       AND ${sql.literal(unentered)} ORDER BY c.created_at, c.id`;

/** Caller holds the recipient lock, also used by send, notification delivery and queue dispatch. */
export const consumeMessages = (
  sql: SqlClient.SqlClient,
  recipient: string,
  ids: readonly string[],
  reason: "consumed_by_wait" | "consumed_by_read" | "deduplicated",
) =>
  Effect.gen(function* () {
    if (ids.length === 0) return;

    const calls = yield* sql<{
      id: string;
      target_turn_id: string | null;
    }>`SELECT c.id, c.target_turn_id FROM agent_bus_calls c
       WHERE c.target_thread_id = ${recipient} AND c.id IN (${uuidSet(sql, ids)}) AND c.tool = 'send_message'
         AND c.message_consumed IS NULL AND ${sql.literal(unentered)} ${rowLock(sql, sql`FOR UPDATE OF c`)}`;

    for (const call of calls) {
      yield* sql`UPDATE agent_bus_calls SET message_consumed = ${reason},
        notify_status = CASE WHEN notify_status = 'pending' THEN 'cancelled' ELSE notify_status END
        WHERE id = ${call.id}`;
      yield* sql`UPDATE turns SET status = 'cancelled', withdrawn = 'consumed', completed_at = ${databaseNow(sql)}
        WHERE id = ${call.target_turn_id} AND status = 'queued'`;
      yield* sql`UPDATE turn_steers SET status = 'failed', reason = ${reason}, updated_at = ${databaseNow(sql)}
        WHERE agent_call_id = ${call.id} AND status IN ('pending', 'accepted', 'dropped')`;
      yield* sql`UPDATE worker_commands SET status = 'failed', completed_at = ${databaseNow(sql)}
        WHERE id IN (SELECT id FROM turn_steers WHERE agent_call_id = ${call.id} AND status = 'failed')
          AND status IN ('pending', 'delivered')`;
    }
  });

/** Only the final text from the same child turn can duplicate a completion report. */
export const deduplicateMessageReport = (
  sql: SqlClient.SqlClient,
  recipient: string,
  child: string,
  turnId: string,
  text: string,
) =>
  Effect.gen(function* () {
    const matching = yield* sql<{ id: string; observed: boolean }>`SELECT c.id,
      (c.message_consumed IN ('consumed_by_wait', 'consumed_by_read')
        OR EXISTS (SELECT 1 FROM turn_steers s WHERE s.agent_call_id = c.id AND s.status = 'delivered')
        OR EXISTS (SELECT 1 FROM turns u WHERE u.id = c.target_turn_id AND
          (u.started_at IS NOT NULL OR EXISTS (SELECT 1 FROM worker_commands w WHERE w.turn_id = u.id
            AND w.kind = 'startTurn' AND w.status IN ('pending', 'delivered', 'completed'))))) IS TRUE AS observed
      FROM agent_bus_calls c
      WHERE c.tool = 'send_message' AND c.status = 'completed' AND c.source_thread_id = ${child}
        AND c.source_turn_id = ${turnId} AND c.target_thread_id = ${recipient}
        AND c.arguments->'files' IS NULL AND c.arguments->>'prompt' = ${text} AND c.message_consumed IS DISTINCT FROM 'deduplicated'`;

    if (matching.length === 0) return false;
    // An observed or entered explicit message wins. Otherwise keep the richer completion report.
    const observed = matching.some((call) => call.observed);

    yield* consumeMessages(
      sql,
      recipient,
      matching.map((call) => call.id),
      "deduplicated",
    );

    return observed;
  });
