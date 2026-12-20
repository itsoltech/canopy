import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isSqlite } from "./storage.ts";

/**
 * A computer approval belongs to one turn. Follow only inputs to that turn, never
 * the whole thread. A report adds the reporting turn to its caller’s inputs.
 * UNION deduplicates cycles and shared ancestors, including parent/child reports.
 * The bus hop limit bounds a path, not the number of inputs across parallel tasks.
 * Missing inputs cannot establish an independent owner request.
 */
export function botDesktopOrigin(turnId: string, excludeDirect = false) {
  return SqlClient.SqlClient.use((sql) => {
    const steer = sql`s.thread_id=u.thread_id AND s.turn_id=u.id AND s.status IN ('pending','accepted','delivered')`;

    const calls = sql`SELECT u.agent_call_id
      UNION ALL SELECT s.agent_call_id FROM turn_steers s WHERE ${steer}
      UNION ALL SELECT s.notification_call_id FROM turn_steers s WHERE ${steer}
      UNION ALL SELECT d.created_by_call_id FROM schedules d WHERE d.id=u.schedule_id`;

    // PostgreSQL otherwise evaluates the correlated IN list against every call in the table.
    // Build it once per input so both engines can look up calls by primary key.
    const matches = isSqlite(sql) ? sql`a.id IN (${calls})` : sql`a.id = ANY(ARRAY(${calls}))`;

    return sql`WITH RECURSIVE inputs(id) AS (
        SELECT id FROM turns WHERE id=${turnId}
        UNION
        SELECT CASE edge.kind WHEN 'resume' THEN u.resumes_turn_id
            WHEN 'report' THEN a.target_turn_id ELSE a.source_turn_id END
        FROM inputs i JOIN turns u ON u.id=i.id
        CROSS JOIN (SELECT 'source' AS kind UNION ALL SELECT 'report' UNION ALL SELECT 'resume') edge
        LEFT JOIN agent_bus_calls a ON edge.kind<>'resume' AND ${matches}
        WHERE (edge.kind='resume' AND u.resumes_turn_id IS NOT NULL)
          OR (edge.kind='source' AND a.id IS NOT NULL)
          OR (edge.kind='report' AND (a.notified_turn_id=u.id OR EXISTS (
            SELECT 1 FROM turn_steers s WHERE ${steer} AND s.notification_call_id=a.id)))
      )
      SELECT 1 WHERE EXISTS (SELECT 1 FROM inputs)
        AND NOT EXISTS (
          SELECT 1 FROM inputs i LEFT JOIN turns u ON u.id=i.id LEFT JOIN threads t ON t.id=u.thread_id
          WHERE u.id IS NULL OR (
            (${!excludeDirect} OR u.id<>${turnId}) AND (
              u.bot_call_id IS NOT NULL OR u.input->>'roomDelegatingBotId' IS NOT NULL
              OR (u.linked_call_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM computer_agent_calls c JOIN computer_peers p
                  ON p.node_id=c.peer_node_id AND p.owner_user_id=c.owner_user_id
                WHERE c.owner_user_id=t.owner_user_id AND c.call_id=u.linked_call_id AND NOT c.detached
                  AND c.target_kind='thread' AND ${linkedThreadOrigin(sql)}))
              OR EXISTS (SELECT 1 FROM interaction_requests q
                WHERE q.question_call_id=u.agent_call_id AND q.answered_by_bot_id IS NOT NULL)
            )
          ) OR EXISTS (
            SELECT 1 FROM turn_steers s WHERE ${steer} AND (
              s.bot_call_id IS NOT NULL OR (s.linked_call_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM computer_agent_calls c
                WHERE c.owner_user_id=t.owner_user_id AND c.direction='incoming' AND c.call_id=s.linked_call_id
                  AND c.target_kind='thread' AND c.target_id=t.id AND c.target_turn_id=u.id AND c.target_steer_id=s.id
                  AND c.actor_kind='thread' AND c.operation='send' AND NOT c.detached
                  AND CAST(c.result->'botOrigin' AS TEXT)='false'
                  AND s.input->'sender'->>'threadId'=CAST(c.actor_id AS TEXT)||'~'||substr(c.peer_node_id,1,16)))
              OR EXISTS (SELECT 1 FROM interaction_requests q
                WHERE q.question_call_id=s.agent_call_id AND q.answer_steer_id=s.id AND q.answered_by_bot_id IS NOT NULL)
            )
          )
        )`.pipe(Effect.map((rows) => !rows.length));
  });
}

/** Only a verified thread-to-thread receipt establishes an independent linked origin. */
export function linkedThreadOrigin(sql: SqlClient.SqlClient) {
  return sql`c.actor_kind='thread' AND CAST(c.result->'botOrigin' AS TEXT)='false' AND (
    (c.direction='incoming' AND c.target_id=t.id AND c.target_turn_id=u.id
      AND u.input->'sender'->>'threadId'=CAST(c.actor_id AS TEXT)||'~'||substr(p.node_id,1,16))
    OR (c.direction='outgoing' AND c.actor_id=t.id AND CAST(u.input->'linkedBotOrigin' AS TEXT)='false'
      AND (u.client_request_id LIKE 'report:'||substr(p.node_id,1,16)||':thread:%'
        OR u.client_request_id LIKE 'question:'||substr(p.node_id,1,16)||':'||CAST(c.call_id AS TEXT)||':%')))`;
}
