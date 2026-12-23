import { Effect } from "effect";
import type { SqlClient, SqlError, Statement } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";
import type { SteerRow } from "./steers.ts";

export function steerRows(sql: SqlClient.SqlClient) {
  return (
    effect: Effect.Effect<readonly SteerRow[], SqlError.SqlError>,
  ): Effect.Effect<readonly SteerRow[], SqlError.SqlError> =>
    isSqlite(sql)
      ? effect.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              ...row,
              input: JSON.parse(String(row.input)),
              created_at: new Date(row.created_at),
              ...(row.background_note != null && { background_note: Boolean(row.background_note) }),
              ...(row.background_item_ids != null && {
                background_item_ids: JSON.parse(String(row.background_item_ids)),
              }),
            })),
          ),
        )
      : effect;
}

export function readSteers(sql: SqlClient.SqlClient, where: Statement.Fragment) {
  // An answer comes from whoever answered, which can be a parent thread, a bot or the owner.
  const source = sql`CASE WHEN s.notification_call_id IS NOT NULL THEN c.target_thread_id
  WHEN c.tool = 'ask_user' THEN q.answered_by_thread_id
  ELSE c.source_thread_id END`;

  const itemIds = isSqlite(sql)
    ? sql`(SELECT json_group_array(n.item_id ORDER BY n.ended_at, n.item_id) FROM background_task_notes n WHERE n.steer_id = s.id)`
    : sql`ARRAY(SELECT n.item_id FROM background_task_notes n WHERE n.steer_id = s.id ORDER BY n.ended_at, n.item_id)`;

  return sql<SteerRow>`
  SELECT s.*, ${source} AS source_thread_id,
         CASE WHEN q.id IS NOT NULL THEN 'answer' END AS source_kind,
         st.title AS source_title, st.provider AS source_provider, st.provider_profile_id AS source_profile_id,
         st.settings ->> 'model' AS source_model, st.project_id AS source_project_id,
         su.model AS sender_turn_model, su.effort AS sender_turn_effort,
         su.provider AS sender_turn_provider, su.provider_profile_id AS sender_turn_profile_id,
         st.worker_id AS source_worker_id,
         b.id AS source_bot_id, b.configuration ->> 'name' AS source_bot_name,
         b.configuration ->> 'shape' AS source_bot_shape, b.configuration ->> 'color' AS source_bot_color,
         CASE WHEN s.background_note THEN ${itemIds} END AS background_item_ids
    FROM turn_steers s LEFT JOIN agent_bus_calls c ON c.id = coalesce(s.agent_call_id, s.notification_call_id)
    LEFT JOIN interaction_requests q ON c.tool = 'ask_user' AND q.question_call_id = s.agent_call_id
    LEFT JOIN threads st ON st.id = ${source}
    LEFT JOIN turns su ON su.id = CASE WHEN s.notification_call_id IS NOT NULL THEN c.target_turn_id
      WHEN c.tool <> 'ask_user' THEN c.source_turn_id END
    LEFT JOIN bot_tool_calls bc ON bc.id = s.bot_call_id
    LEFT JOIN bot_turns bt ON bt.id = bc.turn_id
    LEFT JOIN bots b ON b.id = coalesce(q.answered_by_bot_id, bt.bot_id)
    ${where}`.pipe(steerRows(sql));
}
