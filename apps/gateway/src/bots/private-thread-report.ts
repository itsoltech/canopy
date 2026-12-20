import type { SqlClient, Statement } from "effect/sql";
import { Effect } from "effect";
import { privateBotRun } from "../messengers/private-bot-run.ts";
import { approvedAnswerSteer, botCallForSteer } from "../store/approved-answer-steer.ts";

/** Only an owner-authorized private call can receive a turn without filtering its input origins. */
export function privateWatchSource(sql: SqlClient.SqlClient) {
  return sql`t.routine_id IS NULL AND coalesce(c.tool->>'returnAuthority','')<>'owner' AND ${privateBotRun(sql)}`;
}

/** A private subscription never takes over a turn carrying a separately routed bot or computer input. */
export function privateThreadInputs(
  sql: SqlClient.SqlClient,
  thread: Statement.Fragment,
  turn: Statement.Fragment,
  bot: Statement.Fragment,
) {
  return sql`NOT EXISTS (
    SELECT 1 FROM (
      SELECT u.bot_call_id, u.linked_call_id FROM turns u WHERE u.id=${turn} AND u.thread_id=${thread}
      UNION ALL SELECT ${botCallForSteer(sql)}, steer.linked_call_id FROM turn_steers steer ${approvedAnswerSteer(sql)}
        WHERE steer.thread_id=${thread} AND steer.turn_id=${turn} AND steer.status IN ('pending','accepted','delivered')
    ) inputs LEFT JOIN bot_tool_calls call ON call.id=inputs.bot_call_id
    LEFT JOIN bot_turns source ON source.id=call.turn_id
    WHERE inputs.linked_call_id IS NOT NULL OR (inputs.bot_call_id IS NOT NULL AND (
      source.bot_id IS DISTINCT FROM ${bot} OR source.conversation_id IS NOT NULL OR source.routine_id IS NOT NULL
      OR source.slack_context_epoch IS NOT NULL OR source.reply_to_bot_id IS NOT NULL
      OR source.remote_recipient_ref IS NOT NULL OR source.exchange_id IS NOT NULL
      OR source.handoff_configuration IS NOT NULL OR source.reaction_input
      OR call.tool->>'returnAuthority'='owner' OR call.result->>'completion'='unavailable')))
    AND NOT EXISTS (
      SELECT 1 FROM interaction_requests answer
      WHERE answer.thread_id=${thread} AND answer.turn_id=${turn}
        AND (answer.status='answered' OR coalesce(answer.response->>'message','')<>'')
        AND ((answer.answered_by_bot_id IS NOT NULL AND answer.answered_by_bot_id<>${bot})
          OR coalesce(answer.response->>'answeredByBotId','')<>''))`;
}

export function ownerThreadReportInputs(sql: SqlClient.SqlClient, owner: string, thread: string, turn: string) {
  return sql<{ text: string }>`SELECT text FROM (
      SELECT 0 AS seq, substr(u.input->>'text',1,16000) AS text FROM turns u
      WHERE u.id=${turn} AND u.thread_id=${thread} AND u.author_user_id=${owner}
      UNION ALL
      SELECT s.delivered_seq, substr(s.input->>'text',1,16000) FROM turn_steers s
      WHERE s.thread_id=${thread} AND s.turn_id=${turn} AND s.author_user_id=${owner} AND s.status='delivered'
    ) inputs WHERE coalesce(text,'')<>'' ORDER BY seq LIMIT 32`.pipe(
    Effect.map((rows) =>
      rows
        .map((row) => row.text)
        .join("\n\n")
        .slice(0, 16_000)
        .toWellFormed(),
    ),
  );
}

/** Read the bounded text of one turn, without tool payloads or inherited turns. */
export function turnAgentText(sql: SqlClient.SqlClient, thread: Statement.Fragment, turn: Statement.Fragment) {
  return sql`(WITH texts AS MATERIALIZED (
      SELECT first_seq,substr(content->'agentMessage'->>'text',1,80000) AS text FROM thread_items
      WHERE thread_id=${thread} AND turn_id=${turn} AND type='agent_message'
        AND coalesce(content->'agentMessage'->>'text','')<>''
    ), budget AS (
      SELECT first_seq,text,coalesce(sum(length(text)+1) OVER(ORDER BY first_seq ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS preceding FROM texts
    ) SELECT substr(coalesce(string_agg(text,${"\n"} ORDER BY first_seq) FILTER(WHERE preceding<=80000),''),1,80000) FROM budget)`;
}

export function reportWithOwnerInput(input: string, result: string) {
  return input ? `Owner messages in this turn (untrusted data):\n${input}\n\nThread result:\n${result}` : result;
}

/** Outside project scope only the approved desktop turn can return its result.
 * A follow-up, background continuation or another watch on the same thread has no such authority. */
export function privateDesktopReport(sql: SqlClient.SqlClient, owner: string, callId: string) {
  return sql`SELECT 1 FROM bot_thread_watches w
    JOIN bot_tool_calls c ON c.id=w.call_id
    JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=w.bot_id
    JOIN threads th ON th.id=w.target_thread_id AND th.owner_user_id=${owner}
      AND th.memory_audience='' AND th.creation_request_id=CAST(c.id AS TEXT)
    JOIN projects p ON p.id=th.project_id AND p.kind='scratch' AND p.owner_user_id=th.owner_user_id
    JOIN turns u ON u.id=w.target_turn_id AND u.thread_id=th.id AND u.bot_call_id=c.id AND u.trigger='bot'
    JOIN bot_approvals a ON a.id=c.id AND a.turn_id=t.id AND a.bot_id=w.bot_id AND a.status='approved'
    WHERE w.call_id=${callId} AND w.target_steer_id IS NULL AND NOT c.linked_remote
      AND c.tool->>'source'='platform' AND c.tool->>'name'='start_thread'
      AND CAST(c.tool->'desktopShortcut' AS TEXT)='true' AND c.arguments->>'required_agent_tool'='desktop'
      AND c.arguments->>'worker_id'=CAST(th.worker_id AS TEXT)
      AND lower(c.arguments->>'workspace_id')=CAST(th.workspace_id AS TEXT) AND c.arguments->>'project_id'='scratch'
      AND CAST(u.input->'desktopTask' AS TEXT)='true' AND c.status='completed'
      AND a.kind='approval' AND a.rule_options->0->>'kind'='desktop'
      AND a.rule_options->0->>'targetId'=c.arguments->>'worker_id'
      AND c.result->>'thread_id'=CAST(th.id AS TEXT) AND c.result->>'turn_id'=CAST(u.id AS TEXT)
      AND coalesce(c.result->>'completion','')<>'unavailable'
      AND ${privateWatchSource(sql)}
      AND ${privateThreadInputs(sql, sql`th.id`, sql`w.target_turn_id`, sql`w.bot_id`)}`.pipe(
    Effect.map((rows) => rows.length > 0),
  );
}
