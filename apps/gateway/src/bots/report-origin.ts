import { sharedBotTurn } from "./shared-origin.ts";
import type { SqlClient, Statement } from "effect/sql";

/** A send admitted across audiences by project access has no return route, including explicit callbacks. */
export function hasSendOnlyBotInput(sql: SqlClient.SqlClient, thread: Statement.Fragment, turn: Statement.Fragment) {
  return sql`EXISTS (
    SELECT 1 FROM bot_tool_calls c WHERE c.result->>'completion'='unavailable' AND c.id IN (
      SELECT u.bot_call_id FROM turns u WHERE u.thread_id=${thread} AND u.id=${turn}
      UNION ALL SELECT s.bot_call_id FROM turn_steers s WHERE s.thread_id=${thread} AND s.turn_id=${turn}
        AND s.status IN ('pending','accepted','delivered')
    )
  )`;
}

/** Include the initial input, steers and earlier delivery batches. A turn has one shared transcript. */
export function canReportBotTurn(
  sql: SqlClient.SqlClient,
  thread: Statement.Fragment,
  turn: Statement.Fragment,
  requireSingleOrigin = false,
) {
  return sql`NOT EXISTS (
    WITH inputs AS MATERIALIZED (SELECT c.result->>'completion'='unavailable' AS send_only, i.linked_call_id,
      t.bot_id,t.conversation_id,t.slack_context_epoch,t.routine_id,
      coalesce(i.author_user_id=th.owner_user_id,false) AS owner_input,
      CASE WHEN t.id IS NULL THEN false ELSE ${sharedBotTurn(sql)} END AS shared
    FROM (
      SELECT initial.thread_id,initial.author_user_id,initial.bot_call_id,initial.linked_call_id FROM turns initial
        WHERE initial.thread_id=${thread} AND initial.id=${turn}
      UNION SELECT steer.thread_id,steer.author_user_id,steer.bot_call_id,steer.linked_call_id FROM turn_steers steer
        WHERE steer.thread_id=${thread} AND steer.turn_id=${turn} AND steer.status IN ('pending','accepted','delivered')
      UNION SELECT watch.target_thread_id,NULL::uuid,watch.call_id,NULL::uuid FROM bot_thread_watches watch
        WHERE watch.target_thread_id=${thread} AND watch.target_turn_id=${turn}
    ) i JOIN threads th ON th.id=i.thread_id LEFT JOIN bot_tool_calls c ON c.id=i.bot_call_id LEFT JOIN bot_turns t ON t.id=c.turn_id
    ) SELECT 1 FROM inputs
    HAVING bool_or(send_only) OR (count(DISTINCT (shared,bot_id,CASE WHEN NOT shared THEN conversation_id END,
      CASE WHEN NOT shared THEN slack_context_epoch END,routine_id,linked_call_id))>1
      AND (${requireSingleOrigin} OR bool_or(conversation_id IS NOT NULL OR linked_call_id IS NOT NULL)
        -- A private bot steer can report on the owner's own running turn. Any other input keeps its audience.
        OR (bool_or(shared) AND (count(DISTINCT bot_id)>1 OR NOT bool_and(owner_input OR shared)))))
  )`;
}
