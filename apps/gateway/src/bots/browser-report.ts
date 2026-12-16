import { Effect } from "effect";
import { Invalid } from "../store/errors.ts";
import type { BotTurn } from "./types.ts";
import type { SqlClient } from "effect/sql";
import { botThreadConnection } from "../store/module-access.ts";
import { browserQuestion, browserReturnCall } from "./browser-handoff-receipt.ts";
import { isSqlite } from "./storage.ts";

/** Only a proven private browser report can use this bot's private transcript.
 * Keep this out of delegationCalls: a report is neither an owner grant nor a messenger input.
 * messageDelegatingBot checks mixed origins before writing the immutable bus receipt. */
export function browserReportTurn(sql: SqlClient.SqlClient) {
  if (!isSqlite(sql)) return sql`false`;

  return sql`CASE WHEN t.hops>0 AND (t.client_request_id GLOB 'thread-message:*' OR t.client_request_id GLOB 'thread:*')
    AND t.conversation_id IS NULL AND t.slack_context_epoch IS NULL AND t.routine_id IS NULL
    AND t.handoff_configuration IS NULL AND NOT t.reaction_input AND t.exchange_id IS NULL
    AND t.reply_to_bot_id IS NULL AND t.remote_recipient_ref IS NULL THEN EXISTS (
      SELECT 1 FROM bot_messages m
      JOIN threads th ON th.id=m.sender_id
      JOIN bots b ON b.id=t.bot_id AND b.owner_user_id=th.owner_user_id
      LEFT JOIN agent_bus_calls msg ON msg.id=substr(t.client_request_id,length('thread-message:')+1)
        AND t.client_request_id='thread-message:'||msg.id AND msg.tool='message_delegating_bot'
        AND msg.status='completed' AND msg.result->>'turn_id'=t.id AND msg.result->>'bot_id'=t.bot_id
        AND msg.source_thread_id=th.id
      JOIN bot_thread_watches watch ON watch.target_thread_id=th.id AND watch.bot_id=b.id
      JOIN turns answer ON answer.thread_id=th.id AND answer.id=coalesce(msg.source_turn_id,watch.target_turn_id)
      JOIN bot_tool_calls c ON c.id=watch.call_id AND c.status='completed'
      JOIN bot_turns parent ON parent.id=c.turn_id AND parent.bot_id=b.id AND parent.conversation_id IS NULL
      WHERE m.turn_id=t.id AND m.bot_id=b.id AND m.message_key='input'
        AND m.recipient_id=b.id AND m.kind IN ('message','event') AND m.exchange_id IS NULL
        AND ((msg.id IS NOT NULL AND watch.call_id=${browserReturnCall(sql, sql`b.id`, sql`answer`)})
          OR (th.settings->>'vaultGrantId' IS NOT NULL AND th.settings->>'browserOnly'=1 AND th.memory_audience=''
          AND answer.trigger='bot' AND answer.bot_call_id=watch.call_id AND answer.id=watch.target_turn_id
          AND (msg.id IS NOT NULL OR (watch.delivered AND t.client_request_id='thread:'||watch.call_id
            AND m.kind='event' AND t.hops=watch.hops))))
        AND c.tool->>'source'='platform' AND c.tool->>'name' IN ('start_thread','send_message')
        AND coalesce(c.tool->>'returnAuthority','')<>'owner' AND coalesce(c.result->>'completion','')<>'unavailable'
        AND th.deleted_at IS NULL AND th.archived_at IS NULL AND th.moved_to IS NULL AND answer.rewind_id IS NULL
        AND b.configuration->'project_scope' IS NULL AND (b.configuration->'projectScope' IS NULL
          OR json_type(b.configuration,'$.projectScope.allProjects')='true'
          OR (json_type(b.configuration,'$.projectScope.allProjects')='false'
            AND json_type(b.configuration,'$.projectScope.projectIds')='array'
            AND th.project_id IN (SELECT value FROM json_each(b.configuration,'$.projectScope.projectIds'))))
        AND ${botThreadConnection(sql, sql`b.owner_user_id`)}
    ) ELSE false END`;
}

// Keep the action boundary even if the project grant or the private card disappears during a report.
export function checkBrowserReportTool(sql: SqlClient.SqlClient, turn: BotTurn) {
  if (!isSqlite(sql) || !turn.hops || !/^thread(?:-message)?:/.test(turn.client_request_id)) return Effect.void;

  return sql`SELECT 1 FROM bot_messages m JOIN threads th ON th.id=m.sender_id
       WHERE m.turn_id=${turn.id} AND m.message_key='input' AND th.settings->>'vaultGrantId' IS NOT NULL
      UNION ALL SELECT 1 FROM agent_bus_calls msg
      JOIN turns u ON u.id=msg.source_turn_id AND u.thread_id=msg.source_thread_id
      JOIN interaction_requests q ON q.id=u.agent_call_id AND q.answer_turn_id=u.id AND q.thread_id=u.thread_id
      WHERE msg.id=${turn.client_request_id.slice("thread-message:".length)} AND msg.tool='message_delegating_bot'
        AND msg.result->>'turn_id'=${turn.id} AND msg.result->>'bot_id'=${turn.bot_id} AND ${browserQuestion(sql)}`.pipe(
    Effect.flatMap((rows) =>
      rows.length ? Effect.fail(new Invalid("Browser reports cannot run tools.")) : Effect.void,
    ),
  );
}
