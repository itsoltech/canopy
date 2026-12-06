import { watchReturnGrant } from "../messengers/watch-return-grant.ts";
import { resetConversationScope } from "./reset-conversation-scope.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { isSqlite } from "./storage.ts";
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
  { requireSingleOrigin = false, includeApprovedAnswers = false } = {},
) {
  // An approved bot answer can enter the asking turn through ask_user's agent-bus steer.
  // Only that exact delivery can use the answering call's origin.
  const answerCall = sql`q.response->>'botCallId'`;
  const answerCallId = isSqlite(sql) ? answerCall : sql`(${answerCall})::uuid`;
  const steerCall = includeApprovedAnswers ? sql`coalesce(steer.bot_call_id,${answerCallId})` : sql`steer.bot_call_id`;

  const answer = includeApprovedAnswers
    ? sql`LEFT JOIN interaction_requests q
          ON q.question_call_id=steer.agent_call_id AND q.answer_steer_id=steer.id AND q.turn_id=steer.turn_id`
    : sql``;

  return sql`NOT EXISTS (
    WITH inputs AS MATERIALIZED (SELECT (c.result->>'completion'='unavailable' OR NOT ${watchReturnGrant(sql, sql`c`, sql`t.bot_id`)}) AS send_only, i.linked_call_id,
      t.bot_id,t.conversation_id,t.slack_context_epoch,t.routine_id,
      coalesce(i.author_user_id=th.owner_user_id,false) AS owner_input,
      CASE WHEN t.id IS NULL THEN false ELSE ${sharedBotTurn(sql)} END AS shared,
      ${resetConversationScope(sql, sql`NULL`)} AS shares_private
    FROM (
      SELECT initial.thread_id,initial.author_user_id,initial.bot_call_id,initial.linked_call_id FROM turns initial
        WHERE initial.thread_id=${thread} AND initial.id=${turn}
      UNION SELECT steer.thread_id,steer.author_user_id,${steerCall},steer.linked_call_id
        FROM turn_steers steer ${answer}
        WHERE steer.thread_id=${thread} AND steer.turn_id=${turn} AND steer.status IN ('pending','accepted','delivered')
      UNION SELECT watch.target_thread_id,NULL,watch.call_id,NULL FROM bot_thread_watches watch
        WHERE watch.target_thread_id=${thread} AND watch.target_turn_id=${turn}
    ) i JOIN threads th ON th.id=i.thread_id LEFT JOIN bot_tool_calls c ON c.id=i.bot_call_id LEFT JOIN bot_turns t ON t.id=c.turn_id
    ), origins AS (
      SELECT shared,bot_id,CASE WHEN NOT shared OR NOT shares_private THEN conversation_id END,
        CASE WHEN NOT shared OR NOT shares_private THEN slack_context_epoch END,routine_id,linked_call_id,
        max(CASE WHEN send_only THEN 1 ELSE 0 END) AS blocked,
        max(CASE WHEN conversation_id IS NOT NULL OR linked_call_id IS NOT NULL THEN 1 ELSE 0 END) AS routed,
        min(CASE WHEN owner_input OR shared THEN 1 ELSE 0 END) AS owner_or_shared
      FROM inputs GROUP BY 1,2,3,4,5,6
    )
    SELECT count(*) FROM origins HAVING max(blocked)=1 OR (count(*)>1 AND (
      ${requireSingleOrigin} OR max(routed)=1
      -- A private bot steer can report on the owner's own running turn. Any other input keeps its audience.
      OR (max(CASE WHEN shared THEN 1 ELSE 0 END)=1 AND (count(DISTINCT bot_id)>1 OR min(owner_or_shared)=0))))
  )`;
}
