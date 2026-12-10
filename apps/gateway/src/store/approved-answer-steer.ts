import type { SqlClient } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";

/** An approved bot answer belongs to its exact delivery into the asking turn. */
export function approvedAnswerSteer(sql: SqlClient.SqlClient) {
  return sql`LEFT JOIN interaction_requests q ON q.question_call_id=steer.agent_call_id
    AND q.answer_steer_id=steer.id AND q.turn_id=steer.turn_id AND q.thread_id=steer.thread_id`;
}

export function botCallForSteer(sql: SqlClient.SqlClient) {
  const answerCall = sql`q.response->>'botCallId'`;

  return sql`coalesce(steer.bot_call_id,${isSqlite(sql) ? answerCall : sql`(${answerCall})::uuid`})`;
}
