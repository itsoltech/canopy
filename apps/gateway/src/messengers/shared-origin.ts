import { isSqlite } from "./sql.ts";
import { NODE_REF_LENGTH } from "@canopy/domain/computers";
import type { SqlClient, Statement } from "effect/sql";
import {
  activeConversationSource,
  appliedChannelAuthors,
  currentChannelEpoch,
  withdrawnChannelInput,
} from "./conversation-source.ts";
import { ownerBotInput } from "./owner-turn.ts";

function requestPart(sql: SqlClient.SqlClient, request: Statement.Fragment, delimiter: string, part: number) {
  // json_quote protects arbitrary request IDs before converting their separators to array boundaries.
  return isSqlite(sql)
    ? sql`CASE WHEN ${request} IS NOT NULL THEN coalesce(json_extract('[' || replace(json_quote(${request}),${delimiter},'","') || ']', ${`$[${part - 1}]`}), '') END`
    : sql`split_part(${request}, ${delimiter}, ${part})`;
}

/** Stored request IDs are arbitrary strings for owner inputs. Never cast one without checking it. */
function uuidPart(sql: SqlClient.SqlClient, request: Statement.Fragment, part: number) {
  const value = requestPart(sql, request, ":", part);

  return isSqlite(sql)
    ? sql`CASE WHEN canopy_uuid(lower(${value})) THEN lower(${value}) END`
    : sql`CASE WHEN pg_input_is_valid(${value}, 'uuid') THEN ${value}::uuid END`;
}

function ordinaryTurn(sql: SqlClient.SqlClient, turn: Statement.Fragment) {
  return sql`${turn}.routine_id IS NULL AND ${turn}.handoff_configuration IS NULL AND NOT ${turn}.reaction_input
    AND ${turn}.reply_to_bot_id IS NULL AND ${turn}.exchange_id IS NULL AND ${turn}.remote_recipient_ref IS NULL`;
}

/** An active route alone is insufficient. Verify the input batch and the authors that entered this turn. */
function sharedInput(sql: SqlClient.SqlClient, historical = false) {
  return sql`CASE WHEN t.conversation_id IS NULL THEN EXISTS (
      SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND ${ownerBotInput(sql, historical)}
    ) ELSE EXISTS (
      SELECT 1 ${activeConversationSource(sql, sql`t.bot_id`, sql`t.conversation_id`)}
        AND ${currentChannelEpoch(sql)} AND ${appliedChannelAuthors(sql)}
        AND EXISTS (SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND m.bot_id=t.bot_id
          AND m.message_key='input' AND m.sender_id='channel' AND m.kind='message' AND m.recipient_id=(t.bot_id || ''))
    ) END`;
}

/** Resolve one callback to the persisted platform call that delegated the work. */
function delegationCalls(sql: SqlClient.SqlClient) {
  const requestId = uuidPart(sql, sql`child.client_request_id`, 2);
  const peer = sql`substr(w.peer_node_id,1,${NODE_REF_LENGTH})`;

  return sql`SELECT w.call_id FROM bot_thread_watches w
      WHERE w.bot_id=child.bot_id AND w.call_id=${requestId} AND w.hops=child.hops AND m.sender_id=(w.target_thread_id || '')
        AND m.kind='event' AND (
          (w.delivered AND child.client_request_id='thread:' || w.call_id)
          OR EXISTS (SELECT 1 FROM bot_thread_question_deliveries d WHERE d.call_id=w.call_id
            AND child.client_request_id='thread-question:' || w.call_id || ':' || d.request_id))
    UNION ALL
    SELECT w.call_id FROM agent_bus_calls msg JOIN bot_thread_watches w ON w.target_thread_id=msg.source_thread_id
      LEFT JOIN turn_steers steer ON steer.id=w.target_steer_id AND steer.thread_id=w.target_thread_id
      WHERE msg.id=${requestId} AND child.client_request_id='thread-message:' || msg.id
        AND msg.tool='message_delegating_bot' AND msg.status='completed' AND msg.result->>'turn_id'=(child.id || '')
        AND msg.result->>'bot_id'=(child.bot_id || '') AND (msg.source_thread_id || '')=m.sender_id
        AND w.bot_id=child.bot_id AND (CASE WHEN w.target_steer_id IS NULL THEN w.target_turn_id
          WHEN steer.status='delivered' THEN steer.turn_id WHEN steer.status='queued' THEN steer.queued_turn_id END)=msg.source_turn_id
    UNION ALL
    SELECT w.call_id FROM bots b JOIN computer_peers p ON p.owner_user_id=b.owner_user_id
      JOIN computer_agent_calls w ON w.owner_user_id=p.owner_user_id AND w.peer_node_id=p.node_id
      WHERE b.id=child.bot_id AND ${requestPart(sql, sql`child.client_request_id`, ":", 1)} IN ('report','question')
        AND w.call_id=${uuidPart(sql, sql`child.client_request_id`, 3)}
        AND ${requestPart(sql, sql`child.client_request_id`, ":", 2)}=${peer}
        AND w.actor_id=child.bot_id AND w.actor_kind='bot' AND w.target_kind='thread' AND w.direction='outgoing'
        AND NOT w.detached AND w.report_status<>'dropped' AND w.hops+1=child.hops AND m.kind='event'
        AND m.sender_id=w.target_id || '~' || ${peer}
        AND (child.client_request_id='report:' || ${peer} || ':' || w.call_id || ':' || ${requestPart(sql, sql`w.result->>'turn_id'`, "~", 1)}
          OR child.client_request_id='question:' || ${peer} || ':' || w.call_id || ':' || CAST(${uuidPart(sql, sql`child.client_request_id`, 4)} AS TEXT))`;
}

/** A bot_turns alias t, including historical turns. The caller scopes the bot and fences live actions separately. */
export function sharedBotTurn(sql: SqlClient.SqlClient, delegationAccess?: Statement.Fragment) {
  // SQLite must resolve the callback's call ID before looking up its parent. Reversing
  // those joins walks the bot's historical turns and reruns the correlated origin query.
  const parentJoin = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

  const calls = isSqlite(sql)
    ? sql`CROSS JOIN bot_tool_calls call ON call.id IN (${delegationCalls(sql)})`
    : sql`CROSS JOIN LATERAL (${delegationCalls(sql)}) origin JOIN bot_tool_calls call ON call.id=origin.call_id`;

  return sql`(${ordinaryTurn(sql, sql`t`)} AND CASE WHEN t.hops=0 THEN ${sharedInput(sql, true)}
    ELSE EXISTS (WITH RECURSIVE sources(id) AS (
      SELECT t.id UNION
      SELECT parent.id FROM sources s JOIN bot_turns child ON child.id=s.id
        JOIN bot_messages m ON m.turn_id=child.id AND m.bot_id=child.bot_id AND m.recipient_id=(child.bot_id || '')
          AND m.message_key IN ('input','reset-origin') AND m.exchange_id IS NULL
        ${calls} AND call.tool->>'source'='platform'
        ${parentJoin} bot_turns parent ON parent.id=call.turn_id AND parent.bot_id=child.bot_id AND parent.hops<child.hops
          AND parent.conversation_id IS NOT DISTINCT FROM child.conversation_id
          AND parent.slack_context_epoch IS NOT DISTINCT FROM child.slack_context_epoch
          AND ${ordinaryTurn(sql, sql`parent`)}
      WHERE child.hops>0 ${delegationAccess ? sql`AND ${delegationAccess}` : sql``}
    ) SELECT 1 FROM sources s JOIN bot_turns t ON t.id=s.id WHERE t.hops=0 AND ${sharedInput(sql, true)}
      AND NOT EXISTS (SELECT 1 FROM sources step JOIN bot_turns callback ON callback.id=step.id
        WHERE callback.conversation_id IS NOT NULL AND ${withdrawnChannelInput(sql, sql`callback`)})) END)`;
}
