import { outsideRunGrant, watchReturnGrant } from "./watch-return-grant.ts";
import { isSqlite } from "./sql.ts";
import { NODE_REF_LENGTH } from "@canopy/domain/computers";
import type { SqlClient, Statement } from "effect/sql";
import {
  activeConversationSource,
  appliedChannelAuthors,
  currentChannelEpoch,
  withdrawnChannelInput,
} from "./conversation-source.ts";
import { ownerBotInput } from "./owner-input.ts";

export function requestPart(sql: SqlClient.SqlClient, request: Statement.Fragment, delimiter: string, part: number) {
  // json_quote protects arbitrary request IDs before converting their separators to array boundaries.
  return isSqlite(sql)
    ? sql`CASE WHEN ${request} IS NOT NULL THEN coalesce(json_extract('[' || replace(json_quote(${request}),${delimiter},'","') || ']', ${`$[${part - 1}]`}), '') END`
    : sql`split_part(${request}, ${delimiter}, ${part})`;
}

/** Stored request IDs are arbitrary strings for owner inputs. Never cast one without checking it. */
export function uuidPart(sql: SqlClient.SqlClient, request: Statement.Fragment, part: number) {
  const value = requestPart(sql, request, ":", part);

  return isSqlite(sql)
    ? sql`CASE WHEN canopy_uuid(lower(${value})) THEN lower(${value}) END`
    : sql`CASE WHEN pg_input_is_valid(${value}, 'uuid') THEN ${value}::uuid END`;
}

function ordinaryTurn(sql: SqlClient.SqlClient, turn: Statement.Fragment) {
  return sql`${turn}.routine_id IS NULL AND ${turn}.handoff_configuration IS NULL AND NOT ${turn}.reaction_input
    AND ${turn}.reply_to_bot_id IS NULL AND ${turn}.exchange_id IS NULL AND ${turn}.remote_recipient_ref IS NULL`;
}

/** The retained batch and every applied steer must still be admitted by the same route. */
export function admittedMessengerInput(sql: SqlClient.SqlClient) {
  return sql`EXISTS (SELECT 1 ${activeConversationSource(sql, sql`t.bot_id`, sql`t.conversation_id`)}
    AND ${currentChannelEpoch(sql)} AND ${appliedChannelAuthors(sql)}
    AND EXISTS (SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND m.bot_id=t.bot_id
      AND m.message_key='input' AND m.sender_id='channel' AND m.kind='message'
      AND m.recipient_id=CAST(t.bot_id AS TEXT) AND m.exchange_id IS NULL))`;
}

function sharedInput(sql: SqlClient.SqlClient, historical = false) {
  return sql`CASE WHEN t.conversation_id IS NULL THEN EXISTS (
      SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND ${ownerBotInput(sql, historical)}
    ) ELSE ${admittedMessengerInput(sql)} END`;
}

function linkedMessageCall(sql: SqlClient.SqlClient, allowRoutine: boolean) {
  const request = sql`child.client_request_id`;
  const peer = sql`substr(p.node_id,1,${NODE_REF_LENGTH})`;
  const delegation = sql`msg.result->>'delegation'`;

  const id = isSqlite(sql)
    ? delegation
    : sql`CASE WHEN pg_input_is_valid(${delegation},'uuid') THEN (${delegation})::uuid END`;

  const join = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

  return sql`SELECT w.call_id FROM bots b ${join} computer_peers p ON p.owner_user_id=b.owner_user_id
    ${join} computer_agent_calls msg ON msg.owner_user_id=p.owner_user_id AND msg.peer_node_id=p.node_id
      AND msg.call_id=${uuidPart(sql, request, 3)} AND msg.direction='incoming'
    JOIN computer_agent_calls w ON w.owner_user_id=p.owner_user_id AND w.peer_node_id=p.node_id
      AND w.call_id=${id} AND w.direction='outgoing'
    WHERE b.id=child.bot_id ${allowRoutine ? sql`` : sql`AND child.conversation_id IS NOT NULL AND ${outsideRunGrant(sql, sql`child.bot_id`)}`}
      AND (p.via_node_id IS NULL OR p.relay_role IN ('home','both'))
      AND p.linked_at<=child.created_at AND NOT msg.detached AND msg.actor_kind='thread' AND msg.target_kind='bot' AND msg.target_id=b.id
      AND msg.operation='message_delegating_bot' AND msg.target_turn_id=child.id AND msg.hops=child.hops
      AND ${request}='thread-message:'||msg.actor_id||'~'||${peer}||':'||msg.call_id
      AND w.target_kind='thread' AND w.target_id=msg.actor_id AND w.actor_kind='bot' AND w.actor_id=b.id
      AND w.notify AND NOT w.detached AND w.report_status<>'dropped' AND w.hops<child.hops
      AND (child.routine_id IS NOT NULL OR (m.sender_id=msg.actor_id||'~'||${peer} AND m.kind='event'))`;
}

/** Resolve one callback to the persisted platform call that delegated the work. */
export function delegationCalls(sql: SqlClient.SqlClient, allowRoutine = false) {
  const requestId = uuidPart(sql, sql`child.client_request_id`, 2);
  const peer = sql`substr(w.peer_node_id,1,${NODE_REF_LENGTH})`;
  const join = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

  // Routine inputs have no message bubble. Their queue key, route, call and originating
  // routine must all match instead. Ordinary callbacks retain their sender even after a reset.
  const sender = (matches: Statement.Fragment) =>
    allowRoutine
      ? sql`((child.routine_id IS NOT NULL AND m.turn_id IS NULL) OR (child.routine_id IS NULL AND ${matches}))`
      : matches;

  return sql`SELECT w.call_id FROM bot_thread_watches w
      WHERE w.bot_id=child.bot_id AND w.call_id=${requestId} AND w.hops=child.hops AND ${sender(sql`m.sender_id=(w.target_thread_id || '') AND m.kind='event'`)} AND (
          (w.delivered AND child.client_request_id='thread:' || w.call_id)
          OR EXISTS (SELECT 1 FROM bot_thread_question_deliveries d WHERE d.call_id=w.call_id
            AND d.request_id=${uuidPart(sql, sql`child.client_request_id`, 3)} AND child.client_request_id='thread-question:' || w.call_id || ':' || d.request_id))
    UNION ALL
    SELECT w.call_id FROM agent_bus_calls msg JOIN bot_thread_watches w ON w.target_thread_id=msg.source_thread_id
        AND w.call_id IN (SELECT u.bot_call_id FROM turns u WHERE u.id=msg.source_turn_id AND u.thread_id=msg.source_thread_id
          UNION ALL SELECT s.bot_call_id FROM turn_steers s WHERE s.thread_id=msg.source_thread_id
            AND (s.status='delivered' AND s.turn_id=msg.source_turn_id OR s.status='queued' AND s.queued_turn_id=msg.source_turn_id))
      LEFT JOIN turn_steers steer ON steer.id=w.target_steer_id AND steer.thread_id=w.target_thread_id
      WHERE msg.id=${requestId} AND child.client_request_id='thread-message:' || msg.id
        AND msg.tool='message_delegating_bot' AND msg.status='completed' AND msg.result->>'turn_id'=(child.id || '')
        AND msg.result->>'bot_id'=(child.bot_id || '') AND ${sender(sql`(msg.source_thread_id || '')=m.sender_id AND m.kind IN ('message','event')`)}
        AND w.bot_id=child.bot_id AND (CASE WHEN w.target_steer_id IS NULL THEN w.target_turn_id
          WHEN steer.status='delivered' THEN steer.turn_id WHEN steer.status='queued' THEN steer.queued_turn_id END)=msg.source_turn_id
    UNION ALL
    SELECT w.call_id FROM bots b ${join} computer_peers p ON p.owner_user_id=b.owner_user_id
      ${join} computer_agent_calls w ON w.owner_user_id=p.owner_user_id AND w.peer_node_id=p.node_id
      WHERE b.id=child.bot_id AND ${requestPart(sql, sql`child.client_request_id`, ":", 1)} IN ('report','question')
        AND w.call_id=${uuidPart(sql, sql`child.client_request_id`, 3)}
        AND ${requestPart(sql, sql`child.client_request_id`, ":", 2)}=${peer}
        AND w.actor_id=child.bot_id AND w.actor_kind='bot' AND w.target_kind='thread' AND w.direction='outgoing'
        AND w.operation IN ('spawn','send') AND (p.via_node_id IS NULL OR p.relay_role IN ('home','both'))
        AND p.linked_at<=child.created_at AND NOT w.detached AND w.report_status<>'dropped' AND w.hops+1=child.hops
        AND ${sender(sql`m.kind='event' AND m.sender_id=w.target_id || '~' || ${peer}`)}
        AND (child.client_request_id='report:' || ${peer} || ':' || w.call_id || ':' || ${requestPart(sql, sql`w.result->>'turn_id'`, "~", 1)}
          OR child.client_request_id='question:' || ${peer} || ':' || w.call_id || ':' || CAST(${uuidPart(sql, sql`child.client_request_id`, 4)} AS TEXT))
    UNION ALL ${linkedMessageCall(sql, allowRoutine)}`;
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
      WHERE child.hops>0 AND (child.conversation_id IS NULL OR NOT ${withdrawnChannelInput(sql, sql`child`)})
        AND ${watchReturnGrant(sql, sql`call`, sql`child.bot_id`)} ${delegationAccess ? sql`AND ${delegationAccess}` : sql``}
    ) SELECT 1 FROM sources s JOIN bot_turns t ON t.id=s.id WHERE t.hops=0 AND ${sharedInput(sql, true)}) END)`;
}

/** A reset chat starts with its visible summary. Scope the floor to its bot and
 * fail closed if an incomplete transfer lacks the summary row. */
export function resetPrivateMessageFloor(sql: SqlClient.SqlClient, bot: string) {
  return isSqlite(sql)
    ? sql`m.seq >= (SELECT CASE WHEN b.history_generation='' THEN 0 ELSE (
      SELECT s.seq FROM bot_messages s WHERE s.turn_id=b.history_generation AND s.bot_id=b.id AND s.message_key='summary'
    ) END FROM bots b WHERE b.id=${bot})`
    : sql`true`;
}
