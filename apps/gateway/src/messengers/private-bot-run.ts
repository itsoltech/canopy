import type { SqlClient, Statement } from "effect/sql";
import { activeConversationSource, currentChannelEpoch, withdrawnChannelInput } from "./conversation-source.ts";
import { CONNECTOR_SETUP_EVENT } from "./bot-activity.ts";
import { ownerBotInput } from "./owner-input.ts";
import { delegationCalls, requestPart, uuidPart } from "./shared-origin.ts";
import { watchReturnGrant } from "./watch-return-grant.ts";
import { isSqlite } from "./sql.ts";

function privateRoute(sql: SqlClient.SqlClient, turn: Statement.Fragment) {
  return sql`${turn}.conversation_id IS NULL AND ${turn}.slack_context_epoch IS NULL
    AND ${turn}.reply_to_bot_id IS NULL AND ${turn}.remote_recipient_ref IS NULL
    AND ${turn}.exchange_id IS NULL AND ${turn}.handoff_configuration IS NULL AND NOT ${turn}.reaction_input`;
}

function retryRoute(sql: SqlClient.SqlClient, newer: Statement.Fragment) {
  return sql`old.conversation_id IS NULL AND ${newer}.conversation_id IS NULL
    AND old.slack_context_epoch IS NULL AND ${newer}.slack_context_epoch IS NULL
    AND old.routine_id IS NULL AND ${newer}.routine_id IS NULL
    AND old.handoff_configuration IS NULL AND ${newer}.handoff_configuration IS NULL
    AND NOT old.reaction_input AND NOT ${newer}.reaction_input
    AND old.reply_to_bot_id IS NOT DISTINCT FROM ${newer}.reply_to_bot_id
    AND old.exchange_id IS NOT DISTINCT FROM ${newer}.exchange_id
    AND old.remote_recipient_ref IS NOT DISTINCT FROM ${newer}.remote_recipient_ref`;
}

// Only harness retries move the input receipt. A retry of a retry can move it again.
// Use the unique (bot_id,client_request_id) index in the forward direction. A later,
// independently submitted input cannot attest to a run that had already finished.
export function receiptTurn(sql: SqlClient.SqlClient, turn: Statement.Fragment) {
  return sql`CASE WHEN ${turn}.status='failed' AND ${turn}.routine_id IS NULL THEN coalesce((
    WITH RECURSIVE attempts(id) AS (
      SELECT ${turn}.id UNION SELECT n.id FROM attempts a JOIN bot_turns old ON old.id=a.id
      JOIN bot_harness_turns h ON h.turn_id=old.id AND h.bot_id=old.bot_id
      JOIN bot_turns n ON n.bot_id=old.bot_id AND n.client_request_id='retry:'||old.id
        AND n.created_at>=old.finished_at AND n.hops=old.hops AND n.input=old.input AND ${retryRoute(sql, sql`n`)}
      WHERE old.status='failed' AND NOT EXISTS (
        SELECT 1 FROM bot_messages orig WHERE orig.turn_id=old.id AND orig.message_key IN ('input','reset-origin'))
    ) SELECT n.id FROM attempts a JOIN bot_turns n ON n.id=a.id JOIN bot_messages moved ON moved.turn_id=n.id
      AND moved.message_key IN ('input','reset-origin') AND moved.created_at<=${turn}.finished_at
      AND (n.id=${turn}.id OR moved.created_at<n.created_at) LIMIT 1
    ), ${turn}.id) ELSE ${turn}.id END`;
}

/**
 * A local thread turn can mix several bot steers in one transcript. The gateway may
 * deliver a single completion to its shared chat. Before granting owner privileges,
 * check any other bot inputs that entered the watched turn, including approved answers.
 */
function compatibleWatchInputs(sql: SqlClient.SqlClient, externalRoot?: Statement.Fragment) {
  const request = sql`q.response->>'botCallId'`;

  const approved = isSqlite(sql)
    ? request
    : sql`CASE WHEN pg_input_is_valid(${request},'uuid') THEN (${request})::uuid END`;

  return sql`NOT EXISTS (SELECT 1 FROM bot_thread_watches watch
    LEFT JOIN turn_steers steer ON steer.id=watch.target_steer_id AND steer.thread_id=watch.target_thread_id
    JOIN turns u ON u.thread_id=watch.target_thread_id AND u.id=CASE WHEN watch.target_steer_id IS NULL
      THEN watch.target_turn_id WHEN steer.status='delivered' THEN steer.turn_id WHEN steer.status='queued' THEN steer.queued_turn_id END
    WHERE watch.call_id=call.id AND EXISTS (SELECT 1 FROM (
      SELECT u.bot_call_id AS id,u.linked_call_id AS linked
      UNION ALL SELECT coalesce(s.bot_call_id,${approved}),s.linked_call_id FROM turn_steers s
        LEFT JOIN interaction_requests q ON q.question_call_id=s.agent_call_id AND q.turn_id=u.id AND q.answer_steer_id=s.id
        WHERE s.thread_id=u.thread_id AND s.turn_id=u.id AND s.status IN ('accepted','delivered','pending')
    ) inputs LEFT JOIN bot_tool_calls other ON other.id=inputs.id LEFT JOIN bot_turns t ON t.id=other.turn_id
      WHERE inputs.linked IS NOT NULL OR (inputs.id IS NOT NULL AND other.turn_id IS DISTINCT FROM parent.id
        AND NOT coalesce(t.bot_id=parent.bot_id AND (EXISTS (SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND ${ownerBotInput(sql, true)})
          ${externalRoot ? sql`OR (${externalRoot})` : sql``}),false))))`;
}

function delegatedParent(sql: SqlClient.SqlClient, access?: Statement.Fragment, externalRoot?: Statement.Fragment) {
  const calls = delegationCalls(sql, true);

  // Resolve the small set of receipt IDs before looking up platform calls and turns.
  const joins = isSqlite(sql)
    ? sql`bot_tool_calls call CROSS JOIN bot_turns parent ON parent.id=call.turn_id WHERE call.id IN (${calls})`
    : sql`LATERAL (${calls}) origin JOIN bot_tool_calls call ON call.id=origin.call_id
      JOIN bot_turns parent ON parent.id=call.turn_id WHERE true`;

  return sql`(SELECT parent.id FROM ${joins}
    AND call.tool->>'source'='platform' AND call.tool->>'name' IN ('start_thread','fork_thread','send_message')
    AND coalesce(call.result->>'completion','')<>'unavailable' AND ${watchReturnGrant(sql, sql`call`, sql`child.bot_id`)}
    AND parent.bot_id=child.bot_id AND parent.routine_id IS NOT DISTINCT FROM child.routine_id
    AND parent.conversation_id IS NOT DISTINCT FROM child.conversation_id
    AND parent.slack_context_epoch IS NOT DISTINCT FROM child.slack_context_epoch
    AND CASE WHEN child.client_request_id LIKE 'thread-message:%' THEN parent.hops<child.hops
      ELSE parent.hops+2=child.hops END AND ${compatibleWatchInputs(sql, externalRoot)}
    ${access ? sql`AND ${access}` : sql``} ORDER BY call.id DESC LIMIT 1)`;
}

function automationParent(sql: SqlClient.SqlClient) {
  // The scheduler uses Date.toISOString() after the "routine:", UUID and separator.
  const scheduled = sql`substr(child.client_request_id,46)`;

  const instant = isSqlite(sql)
    ? sql`strftime('%Y-%m-%dT%H:%M:%fZ',${scheduled})`
    : sql`CASE WHEN pg_input_is_valid(${scheduled},'timestamptz')
        THEN to_char((${scheduled})::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END`;

  return sql`(SELECT call.turn_id FROM bot_routines r JOIN bot_tool_calls call ON call.id=r.id
    JOIN bot_turns creator ON creator.id=call.turn_id AND creator.bot_id=r.bot_id AND creator.hops+1=r.hops
    WHERE child.conversation_id IS NULL AND r.id=child.routine_id AND r.bot_id=child.bot_id AND m.turn_id IS NULL AND call.tool->>'source'='platform'
      AND ((r.kind='routine' AND call.tool->>'name'='create_routine' AND child.hops=r.hops
        AND child.client_request_id='routine:'||r.id||':'||${instant})
      OR (r.kind='trigger' AND call.tool->>'name' IN ('create_trigger','subscribe_thread') AND EXISTS (
        SELECT 1 FROM bot_trigger_batches x WHERE x.id=${uuidPart(sql, sql`child.client_request_id`, 3)}
          AND x.trigger_id=r.id AND x.turn_id=child.id AND x.status='delivered'
          AND child.hops=(CASE WHEN r.hops>x.hops+1 THEN r.hops ELSE x.hops+1 END)
          AND child.client_request_id='trigger:'||r.id||':'||x.id))))`;
}

/** Private history follows only a gateway-issued event and its consumed setup card. */
function connectorParent(sql: SqlClient.SqlClient, id: Statement.Fragment) {
  return sql`(SELECT card.turn_id FROM bot_messages card JOIN bot_turns src ON src.id=card.turn_id
    WHERE card.id=${id} AND child.client_request_id='connector:'||card.id AND child.bot_id=card.bot_id
      AND ${privateContinuationRoute(sql)} AND card.recipient_id='user' AND card.exchange_id IS NULL
      AND m.sender_id='system' AND m.kind='event' AND card.sender_id='activity' AND card.kind='event'
      AND src.bot_id=child.bot_id AND src.status='completed' AND src.hops=0
      AND EXISTS (SELECT 1 FROM bot_tool_calls c WHERE c.turn_id=src.id AND c.status='completed'
        AND c.tool->>'source'='platform' AND c.tool->>'name' IN ('add_connector','request_connector_sign_in')
        AND c.result->>'status'='awaiting_owner'
        AND card.message_key LIKE ${`activity:${CONNECTOR_SETUP_EVENT}:`}||(c.result->>'id')||':ready:%'))`;
}

/** Both the owner decision and the private history edge require the original platform receipt and card. */
export function vaultReceipt(sql: SqlClient.SqlClient) {
  return sql`FROM personal_vault_requests r
    JOIN bots b ON b.id=r.bot_id AND b.owner_user_id=r.owner_user_id
    JOIN bot_turns t ON t.id=r.turn_id AND t.bot_id=b.id
    JOIN bot_messages card ON card.turn_id=t.id AND card.bot_id=b.id AND card.message_key='activity:vault:'||r.id
      AND card.sender_id='activity' AND card.kind='event' AND card.recipient_id='user' AND card.exchange_id IS NULL
    JOIN bot_tool_calls c ON c.turn_id=t.id AND c.status='completed' AND c.tool->>'source'='platform'
      AND c.tool->>'name'=CASE WHEN r.operation='payment' THEN 'request_payment' ELSE 'request_vault_access' END
      AND c.result->>'id'=r.id AND c.result->>'status'='awaiting_owner'`;
}

export function privateContinuationRoute(sql: SqlClient.SqlClient) {
  return sql`child.hops=1 AND child.routine_id IS NULL AND child.resume_approval_id IS NULL
    AND ${privateRoute(sql, sql`child`)}`;
}

// Keep historical provenance independent of later grant revocation. Live admission checks the grant separately.
function vaultParent(sql: SqlClient.SqlClient, id: Statement.Fragment) {
  if (!isSqlite(sql)) return sql`NULL`;

  return sql`(SELECT t.id ${vaultReceipt(sql)} WHERE r.id=${id} AND r.bot_id=child.bot_id
    AND child.client_request_id='vault:'||r.id AND ${privateContinuationRoute(sql)} AND m.sender_id='system' AND m.kind='event'
    AND t.status='completed' AND t.hops=0 AND t.routine_id IS NULL AND ${privateRoute(sql, sql`t`)}
    AND r.status IN ('granted','reported','declined'))`;
}

function parentId(sql: SqlClient.SqlClient, access?: Statement.Fragment, externalRoot?: Statement.Fragment) {
  const request = sql`child.client_request_id`;
  const id = uuidPart(sql, request, 2);
  const event = sql`(child.routine_id IS NOT NULL OR (m.kind='event' AND m.sender_id='system'))`;

  const source = requestPart(sql, request, ":", 1);

  return sql`CASE WHEN ${source}='retry' THEN (SELECT old.id FROM bot_turns old JOIN bot_harness_turns h ON h.turn_id=old.id AND h.bot_id=old.bot_id
      WHERE old.id=${id} AND ${request}='retry:'||old.id AND old.status='failed' AND old.bot_id=child.bot_id
        AND ${retryRoute(sql, sql`child`)} AND old.input=child.input AND old.hops=child.hops
        AND child.created_at>=old.finished_at AND m.created_at<child.created_at AND m.created_at<=old.finished_at AND NOT EXISTS (SELECT 1 FROM bot_messages src
          WHERE src.turn_id=old.id AND src.message_key IN ('input','reset-origin')))
    WHEN ${source}='connector' THEN ${connectorParent(sql, id)}
    WHEN ${source}='vault' THEN ${vaultParent(sql, id)}
    WHEN ${source}='parked' THEN (SELECT a.turn_id FROM bot_approvals a JOIN bot_tool_calls c ON c.id=a.id AND c.turn_id=a.turn_id
      JOIN bot_turns src ON src.id=a.turn_id WHERE a.id=${id} AND ${request}='parked:'||a.id AND a.parked
        AND child.conversation_id IS NULL AND a.bot_id=child.bot_id AND a.status IN ('approved','discarded','expired') AND src.hops=child.hops
        AND child.resume_approval_id IS NOT DISTINCT FROM
          (CASE WHEN a.kind='approval' AND a.status='approved' THEN a.id END)
        AND src.routine_id IS NOT DISTINCT FROM child.routine_id AND ${event})
    WHEN ${source}='wakeup' THEN (SELECT c.turn_id FROM bot_wakeups w JOIN bot_tool_calls c ON c.id=w.id
      JOIN bot_turns src ON src.id=c.turn_id WHERE w.id=${id} AND ${request}='wakeup:'||w.id AND w.delivered
        AND w.bot_id=child.bot_id AND w.hops=child.hops AND src.hops+1=w.hops
        AND c.tool->>'source'='platform' AND c.tool->>'name'='schedule_wakeup'
        AND src.conversation_id IS NOT DISTINCT FROM child.conversation_id
        AND src.slack_context_epoch IS NOT DISTINCT FROM child.slack_context_epoch
        AND src.routine_id IS NOT DISTINCT FROM child.routine_id AND ${event})
    WHEN ${source} IN ('routine','trigger') THEN ${automationParent(sql)}
    ELSE CASE WHEN child.hops>0 THEN ${delegatedParent(sql, access, externalRoot)} END END`;
}

/** Historical or live bot_turns alias t. The caller fences live actions and scopes the owner. */
export function privateBotRun(sql: SqlClient.SqlClient, delegationAccess?: Statement.Fragment) {
  return provenBotRun(sql, delegationAccess);
}

/** Adding external roots is an explicit grant of the caller. A delegated or scheduled run
 * must still trace each edge to one of those admitted inputs. UNION terminates cycles. */
export function provenBotRun(
  sql: SqlClient.SqlClient,
  delegationAccess?: Statement.Fragment,
  origin?: "chat" | { enabled: Statement.Fragment; root: Statement.Fragment; parent: Statement.Fragment },
) {
  const external = origin === "chat" ? undefined : origin;
  const relay = sql`(child.exchange_id IS NOT NULL OR child.reply_to_bot_id IS NOT NULL OR child.remote_recipient_ref IS NOT NULL)`;
  const root = external && sql`CASE WHEN ${external.enabled} THEN (${external.root}) ELSE false END`;
  const parent = parentId(sql, delegationAccess, root);

  const edge = external
    ? sql`CASE WHEN ${relay} AND substr(child.client_request_id,1,6)<>'retry:'
        THEN CASE WHEN ${external.enabled} THEN ${external.parent} END ELSE ${parent} END`
    : parent;

  const childRoute = external
    ? sql`child.handoff_configuration IS NULL AND NOT child.reaction_input
      AND (${external.enabled} OR (child.conversation_id IS NULL AND NOT ${relay}))
      AND CASE WHEN child.conversation_id IS NULL THEN child.slack_context_epoch IS NULL ELSE EXISTS (
        SELECT 1 FROM bot_turns t WHERE t.id=child.id AND EXISTS (SELECT 1
          ${activeConversationSource(sql, sql`t.bot_id`, sql`t.conversation_id`)}
          AND ${currentChannelEpoch(sql)} AND NOT ${withdrawnChannelInput(sql, sql`t`)})) END`
    : privateRoute(sql, sql`child`);

  return sql`(${external ? sql`true` : privateRoute(sql, sql`t`)} AND (t.routine_id IS NULL
    OR t.status IN ('completed','failed','interrupted') OR EXISTS (
      SELECT 1 FROM bot_routines r WHERE r.id=t.routine_id AND r.bot_id=t.bot_id AND r.enabled AND r.deleted_at IS NULL))
    AND EXISTS (
    WITH RECURSIVE sources(id,bot_id) AS (
      SELECT t.id,t.bot_id UNION
      SELECT ${edge},s.bot_id FROM sources s JOIN bot_turns child ON child.id=s.id AND child.bot_id=s.bot_id
        LEFT JOIN bot_messages m ON m.turn_id=${receiptTurn(sql, sql`child`)} AND m.message_key IN ('input','reset-origin')
      WHERE ${childRoute}
        ${
          origin === "chat"
            ? sql`AND child.routine_id IS NULL AND child.client_request_id NOT LIKE 'wakeup:%'
          AND child.client_request_id NOT LIKE 'vault:%' AND m.message_key='input' AND m.messenger_label IS NULL`
            : sql``
        }
        AND ((child.routine_id IS NOT NULL AND m.turn_id IS NULL) OR (child.routine_id IS NULL AND m.bot_id=child.bot_id
        AND m.recipient_id=CAST(child.bot_id AS TEXT) AND m.exchange_id IS NOT DISTINCT FROM child.exchange_id
        AND (m.message_key='input' OR child.status IN ('completed','failed','interrupted'))))
    ) SELECT 1 FROM sources s JOIN bot_turns t ON t.id=s.id AND t.bot_id=s.bot_id WHERE
      EXISTS (SELECT 1 FROM bot_messages m WHERE m.id=(
        SELECT orig.id FROM bot_messages orig WHERE orig.turn_id=${receiptTurn(sql, sql`t`)}
          AND orig.message_key IN ('input','reset-origin') LIMIT 1) AND ${ownerBotInput(sql, origin !== "chat")}
        ${origin === "chat" ? sql`AND m.messenger_label IS NULL` : sql``})
      ${root ? sql`OR (${root})` : sql``}
  ))`;
}
