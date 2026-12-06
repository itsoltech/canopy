import { NODE_REF_LENGTH } from "@canopy/domain/computers";
import type { SqlClient } from "effect/sql";
import { receiptTurn } from "./private-bot-run.ts";
import { uuidPart } from "./shared-origin.ts";
import { isSqlite, rowLock } from "./sql.ts";

/** Gateway admission creates both the platform call and a sender-side receipt tied to its intended recipient. */
function localSend(sql: SqlClient.SqlClient) {
  return sql`JOIN bot_turns source ON source.id=call.turn_id
    JOIN bots sender ON sender.id=source.bot_id AND sender.deleted_at IS NULL
      AND sender.archived_at IS NULL AND sender.moved_to IS NULL
    JOIN bot_messages sent ON sent.turn_id=source.id AND sent.bot_id=sender.id
      AND sent.message_key=CAST(call.id AS TEXT) AND sent.exchange_id=call.id AND sent.kind='event'
      AND sent.sender_id=CAST(sender.id AS TEXT)
    JOIN bots recipient ON CAST(recipient.id AS TEXT)=sent.recipient_id AND recipient.owner_user_id=sender.owner_user_id
      AND recipient.deleted_at IS NULL AND recipient.archived_at IS NULL AND recipient.moved_to IS NULL`;
}

const platformSend = (sql: SqlClient.SqlClient) =>
  sql`call.tool->>'source'='platform' AND call.tool->>'name'='send_bot_message'`;

function incomingLinkedSend(sql: SqlClient.SqlClient, lock: boolean) {
  const peer = sql`substr(p.node_id,1,${NODE_REF_LENGTH})`;
  const join = isSqlite(sql) ? sql`CROSS JOIN` : sql`JOIN`;

  return sql`EXISTS (SELECT 1 FROM bots b ${join} computer_peers p ON p.owner_user_id=b.owner_user_id
    ${join} computer_agent_calls link ON link.owner_user_id=p.owner_user_id AND link.peer_node_id=p.node_id
      AND link.call_id=t.exchange_id AND link.direction='incoming'
    WHERE b.id=t.bot_id AND (p.via_node_id IS NULL OR p.relay_role IN ('origin','both'))
      AND p.linked_at<=t.created_at AND NOT link.detached AND link.report_status<>'dropped'
      AND link.operation='send' AND link.target_kind='bot' AND link.target_id=t.bot_id AND link.target_turn_id=t.id
      AND link.actor_kind='bot'
      AND link.hops=t.hops AND m.sender_id=t.remote_recipient_ref
      AND t.remote_recipient_ref=link.actor_id||'~'||${peer}
      AND t.client_request_id='linked:'||${peer}||':'||link.call_id
      ${lock ? rowLock(sql, sql`FOR SHARE OF p, link`) : sql``})`;
}

/** Terminal proof for an input at its destination bot. The sender's active peer or same-owner bot must still exist. */
export function admittedExchangeInput(sql: SqlClient.SqlClient, lock: boolean) {
  return sql`EXISTS (SELECT 1 FROM bot_messages m WHERE m.turn_id=${receiptTurn(sql, sql`t`)} AND m.bot_id=t.bot_id
    AND m.message_key='input' AND m.kind='event' AND m.exchange_id=t.exchange_id AND m.recipient_id=CAST(t.bot_id AS TEXT)
    AND CASE WHEN t.remote_recipient_ref IS NOT NULL AND t.reply_to_bot_id IS NULL THEN ${incomingLinkedSend(sql, lock)}
      WHEN t.reply_to_bot_id IS NOT NULL AND t.remote_recipient_ref IS NULL THEN EXISTS (
        SELECT 1 FROM bot_tool_calls call ${localSend(sql)} WHERE call.id=t.exchange_id AND ${platformSend(sql)}
          AND t.bot_id=recipient.id AND t.reply_to_bot_id=sender.id AND m.sender_id=sent.sender_id
          AND t.client_request_id='bot:'||call.id AND t.hops=source.hops+1
          ${lock ? rowLock(sql, sql`FOR SHARE OF sender, recipient, sent`) : sql``})
      ELSE false END)`;
}

function localReply(sql: SqlClient.SqlClient, lock: boolean) {
  return sql`SELECT source.id FROM bot_tool_calls call ${localSend(sql)}
    JOIN bot_turns accepted ON accepted.bot_id=recipient.id AND accepted.client_request_id='bot:'||call.id
      AND accepted.reply_to_bot_id=sender.id AND accepted.exchange_id=call.id
    JOIN bot_turns responder ON responder.id=${uuidPart(sql, sql`child.client_request_id`, 2)}
      AND responder.id=${receiptTurn(sql, sql`accepted`)}
      AND responder.bot_id=recipient.id AND responder.reply_to_bot_id=sender.id AND responder.exchange_id=call.id
      AND responder.status='completed'
    JOIN bot_messages answer ON answer.turn_id=responder.id AND answer.message_key='answer' AND answer.kind='message'
      AND answer.bot_id=responder.bot_id AND answer.sender_id=sent.recipient_id AND answer.recipient_id=sent.sender_id
      AND answer.exchange_id=call.id
    WHERE call.id=child.exchange_id AND ${platformSend(sql)} AND source.bot_id=child.bot_id
      AND child.client_request_id='reply:'||responder.id AND child.hops=responder.hops+1 AND responder.hops=source.hops+1
      AND child.conversation_id IS NOT DISTINCT FROM source.conversation_id
      AND child.slack_context_epoch IS NOT DISTINCT FROM source.slack_context_epoch
      AND child.routine_id IS NOT DISTINCT FROM source.routine_id
      AND (child.routine_id IS NOT NULL OR (m.kind='event' AND m.sender_id=sent.recipient_id))
      ${lock ? rowLock(sql, sql`FOR SHARE OF sender, recipient, sent, answer`) : sql``}`;
}

function linkedReport(sql: SqlClient.SqlClient, lock: boolean) {
  const peer = sql`substr(p.node_id,1,${NODE_REF_LENGTH})`;
  const event = uuidPart(sql, sql`child.client_request_id`, 4);

  return sql`SELECT source.id FROM bot_tool_calls call JOIN bot_turns source ON source.id=call.turn_id
    JOIN bots b ON b.id=source.bot_id JOIN computer_peers p ON p.owner_user_id=b.owner_user_id AND p.linked_at<=child.created_at
    JOIN computer_agent_calls link ON link.owner_user_id=p.owner_user_id AND link.peer_node_id=p.node_id
      AND link.call_id=call.id AND link.direction='outgoing' AND link.operation='send'
    JOIN computer_agent_calls received ON received.owner_user_id=link.owner_user_id AND received.peer_node_id=p.node_id
      AND received.call_id=link.call_id AND received.direction='incoming' AND received.operation='report'
      AND received.actor_id=link.target_id AND received.actor_kind='bot' AND received.target_kind='bot'
      AND received.target_id=child.bot_id AND received.target_turn_id=child.id AND received.hops=child.hops AND NOT received.detached
    WHERE call.id=child.exchange_id AND ${platformSend(sql)} AND source.bot_id=child.bot_id
      AND (p.via_node_id IS NULL OR p.relay_role IN ('home','both'))
      AND link.actor_id=b.id AND link.actor_kind='bot' AND link.target_kind='bot'
      AND link.notify AND NOT link.detached AND link.report_status<>'dropped'
      AND link.hops=source.hops+1 AND child.hops=link.hops+1
      AND link.result->>'turn_id'=CAST(${event} AS TEXT)||'~'||${peer}
      AND link.result->>'thread_id'=link.target_id||'~'||${peer}
      AND child.client_request_id='report:'||${peer}||':'||link.call_id||':'||CAST(${event} AS TEXT)
      AND child.conversation_id IS NOT DISTINCT FROM source.conversation_id
      AND child.slack_context_epoch IS NOT DISTINCT FROM source.slack_context_epoch
      AND child.routine_id IS NOT DISTINCT FROM source.routine_id
      AND (child.routine_id IS NOT NULL OR (m.kind='event' AND m.sender_id=link.target_id||'~'||${peer}))
      ${lock ? rowLock(sql, sql`FOR SHARE OF p, link, received`) : sql``}`;
}

/** Returning answers resume the caller's verified source, including its current messenger subscription. */
export function exchangeParent(sql: SqlClient.SqlClient, lock: boolean) {
  return sql`CASE WHEN child.reply_to_bot_id IS NULL AND child.remote_recipient_ref IS NULL
    AND child.exchange_id IS NOT NULL THEN CASE
      WHEN substr(child.client_request_id,1,6)='reply:' THEN (${localReply(sql, lock)})
      WHEN substr(child.client_request_id,1,7)='report:' THEN (${linkedReport(sql, lock)})
    END END`;
}
