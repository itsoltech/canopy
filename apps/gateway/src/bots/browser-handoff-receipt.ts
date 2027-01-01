import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "./storage.ts";

export const browserHandoffKey = "browser-handoff";

export function browserQuestion(sql: SqlClient.SqlClient) {
  return sql`q.kind='question' AND q.tool_name='ask_user'
    AND q.request->>'browser_handoff'=${isSqlite(sql) ? 1 : "true"}`;
}

/** Cancellation has no author. The gateway's fixed dismissal can be reported as text,
 * but cannot authorize a transfer, a further handoff or a return of control. */
function fixedDismissal(sql: SqlClient.SqlClient) {
  const response = JSON.stringify({
    allow: false,
    allowForSession: false,
    message: "",
    answerJson: "",
    cancelled: true,
  });

  return sql`(handoff.status='cancelled' AND handoff.answered_by IS NULL
    AND ${isSqlite(sql) ? sql`canopy_json_equal(handoff.response,${response})` : sql`handoff.response=${response}::jsonb`})`;
}

/** Match both the delivery receipt and the private card. */
export function browserReturnReceipt(sql: SqlClient.SqlClient, bot: Statement.Fragment, reportDismissal = false) {
  return sql`FROM interaction_requests handoff
    JOIN threads home ON home.id=handoff.thread_id AND home.memory_audience=''
    JOIN bot_thread_question_deliveries sent ON sent.request_id=handoff.id
    JOIN bot_tool_calls call ON call.id=sent.call_id
    JOIN bot_messages card ON card.turn_id=call.turn_id AND card.bot_id=${bot}
      AND card.sender_id='activity' AND card.kind='event' AND card.recipient_id='user'
      AND card.message_key=${`activity:${browserHandoffKey}:`}||handoff.thread_id||':'||handoff.id
    WHERE handoff.id=handoff.question_call_id AND handoff.kind='question' AND handoff.tool_name='ask_user'
      AND ((handoff.status='answered' AND handoff.answered_by=home.owner_user_id)
        ${reportDismissal ? sql`OR ${fixedDismissal(sql)}` : sql``})
      AND handoff.routed_to='human' AND NOT handoff.question_wait
      AND handoff.request->>'browser_handoff'=${isSqlite(sql) ? 1 : "true"}`;
}

/** Reattach the answer turn to its exact private delegation for input-origin checks. */
export function browserReturnCall(
  sql: SqlClient.SqlClient,
  bot: Statement.Fragment,
  turn: Statement.Fragment,
  reportDismissal = false,
) {
  return sql`(SELECT sent.call_id ${browserReturnReceipt(sql, bot, reportDismissal)}
    AND handoff.id=${turn}.agent_call_id AND handoff.thread_id=${turn}.thread_id
    AND handoff.answer_turn_id=${turn}.id AND ${turn}.trigger='agent_bus')`;
}
