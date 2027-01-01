import { privateThreadInputs } from "./private-thread-report.ts";
import { watchReturnGrant } from "../messengers/watch-return-grant.ts";
import { resetConversationScope } from "./reset-conversation-scope.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { approvedAnswerSteer, botCallForSteer } from "../store/approved-answer-steer.ts";
import { browserReturnCall, browserReturnReceipt } from "./browser-handoff-receipt.ts";
import { isSqlite } from "./storage.ts";
import type { SqlClient, Statement } from "effect/sql";

/** An interaction can add text to the model without producing a steer or a client message ID. */
function hasUnscopedInteractionInput(sql: SqlClient.SqlClient, thread: Statement.Fragment, turn: Statement.Fragment) {
  return sql`EXISTS(SELECT 1 FROM interaction_requests q
    WHERE q.thread_id=${thread} AND q.turn_id=${turn}
      AND (q.status='answered' OR coalesce(q.response->>'message','')<>''))`;
}

export function noUnscopedInteractionInput(
  sql: SqlClient.SqlClient,
  thread: Statement.Fragment,
  turn: Statement.Fragment,
) {
  return sql`NOT ${hasUnscopedInteractionInput(sql, thread, turn)}`;
}

/** A completed send_message from the watched parent turn to its direct child. */
function parentChildMessage(
  sql: SqlClient.SqlClient,
  callId: Statement.Fragment,
  targetTurn: Statement.Fragment,
  allowPendingSteer = false,
) {
  return sql`EXISTS (
    SELECT 1 FROM agent_bus_calls c
    WHERE c.id=${callId} AND c.tool='send_message' AND c.status='completed'
      AND c.source_thread_id=parent.id AND c.source_turn_id=steer.turn_id
      AND c.target_thread_id=side.id
      AND ${allowPendingSteer ? sql`(c.target_turn_id IS NULL OR c.target_turn_id=${targetTurn})` : sql`c.target_turn_id=${targetTurn}`}
  )`;
}

/** One steer can combine several watches. Count every note, including those without a verifiable source. */
function sameTurnWatchdogs(sql: SqlClient.SqlClient, steer: Statement.Fragment) {
  if (!isSqlite(sql)) return sql`false`;

  return sql`EXISTS (
    SELECT count(*) FROM process_watchdog_notes n
    LEFT JOIN process_watchdogs w ON w.id=n.watchdog_id AND w.thread_id=n.thread_id
      AND n.thread_id=${steer}.thread_id AND n.status IN ('steering','delivered')
    LEFT JOIN agent_bus_calls creator ON creator.id=w.call_id AND creator.tool='create_watchdog'
      AND creator.status='completed' AND creator.result->>'watchdog_id'=w.id
      AND creator.source_thread_id=w.thread_id AND creator.source_turn_id=${steer}.turn_id
      AND (w.target_kind<>'task' OR EXISTS (
        SELECT 1 FROM thread_items task WHERE task.thread_id=w.thread_id AND task.item_id=w.target_task_id
          AND task.type='background_task' AND task.turn_id=${steer}.turn_id
      ))
    WHERE n.steer_id=${steer}.id
    HAVING count(*)>0 AND count(creator.id)=count(*)
  )`;
}

/** Only gateway receipts can establish that a background note adds no new audience. */
function sameAudienceNote(sql: SqlClient.SqlClient, steer: Statement.Fragment) {
  return sql`(${steer}.background_note AND (EXISTS (
    SELECT 1 FROM pr_check_notes n WHERE n.thread_id=${steer}.thread_id AND n.steer_id=${steer}.id
      AND n.status IN ('steering','delivered')
  ) OR ${sameTurnWatchdogs(sql, steer)}))`;
}

/** Every turn of the child through the replying turn has only the watched parent's audience. */
function cleanChildPrefix(sql: SqlClient.SqlClient) {
  return sql`EXISTS (
      SELECT 1 FROM turns first
      WHERE first.thread_id=side.id AND first.id=spawn.target_turn_id
        AND first.ordinal=1 AND first.ordinal<=child.ordinal
        AND first.trigger='agent_bus' AND first.agent_call_id=spawn.id
        AND first.rewind_id IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM turns u
      WHERE u.thread_id=side.id
        AND (u.ordinal<=child.ordinal
          OR (u.first_seq IS NOT NULL AND (child.first_seq IS NULL OR u.first_seq<=child.first_seq)))
        AND (
          u.rewind_id IS NOT NULL
          OR u.trigger<>'agent_bus'
          OR u.author_user_id IS NOT NULL
          OR u.bot_call_id IS NOT NULL
          OR u.linked_call_id IS NOT NULL
          OR u.schedule_id IS NOT NULL
          OR u.interaction_request_id IS NOT NULL
          OR u.background_task_item_id IS NOT NULL
          OR CASE WHEN u.id=spawn.target_turn_id
            THEN u.ordinal<>1 OR u.agent_call_id IS DISTINCT FROM spawn.id
            ELSE u.ordinal<=1 OR NOT ${parentChildMessage(sql, sql`u.agent_call_id`, sql`u.id`)}
          END
          OR EXISTS (
            SELECT 1 FROM turn_steers extra
            WHERE extra.thread_id=side.id AND extra.turn_id=u.id
              AND extra.status IN ('pending','accepted','delivered')
              AND NOT ${sameAudienceNote(sql, sql`extra`)}
              AND NOT (
                extra.author_user_id IS NULL
                AND extra.bot_call_id IS NULL
                AND extra.linked_call_id IS NULL
                AND extra.notification_call_id IS NULL
                AND NOT extra.background_note
                AND ${parentChildMessage(sql, sql`extra.agent_call_id`, sql`u.id`, true)}
              )
          )
          OR ${hasUnscopedInteractionInput(sql, sql`side.id`, sql`u.id`)}
        )
    )`;
}

/** A direct child spawned by the watched turn inherits its inputs while every turn and steer comes only from that turn. */
function inheritedChildSteer(sql: SqlClient.SqlClient) {
  return sql`EXISTS (
    SELECT 1 FROM agent_bus_calls reply
    JOIN turns child ON child.id=CASE WHEN steer.notification_call_id IS NOT NULL
      THEN reply.target_turn_id ELSE reply.source_turn_id END
    JOIN threads side ON side.id=child.thread_id
    JOIN agent_bus_calls spawn ON spawn.id=side.spawned_by_call_id
      AND spawn.tool='spawn_thread' AND spawn.status='completed'
    JOIN threads parent ON parent.id=steer.thread_id AND parent.id=side.parent_thread_id
      AND parent.owner_user_id=side.owner_user_id AND parent.memory_audience=side.memory_audience
    WHERE reply.id=coalesce(steer.notification_call_id,steer.agent_call_id) AND reply.status='completed'
      AND spawn.source_thread_id=parent.id AND spawn.source_turn_id=steer.turn_id
      AND spawn.target_thread_id=side.id
      AND child.rewind_id IS NULL
      AND ((steer.notification_call_id=reply.id AND reply.notified_steer_id=steer.id
          AND ((reply.tool='spawn_thread' AND reply.id=spawn.id) OR reply.tool='send_message')
          AND reply.source_thread_id=parent.id AND reply.source_turn_id=steer.turn_id
          AND reply.target_thread_id=side.id AND reply.target_turn_id=child.id)
        OR (steer.agent_call_id=reply.id AND reply.tool='send_message'
          AND reply.source_thread_id=side.id AND reply.source_turn_id=child.id
          AND reply.target_thread_id=parent.id
          AND (reply.target_turn_id IS NULL OR reply.target_turn_id=steer.turn_id)))
      AND ${cleanChildPrefix(sql)}
  )`;
}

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

/** Ignore just the fixed browser update delivered into its own asking turn. */
function browserReturnSteer(sql: SqlClient.SqlClient, botId: string, reportDismissal: boolean) {
  return sql`EXISTS (
    SELECT 1 ${browserReturnReceipt(sql, sql`${botId}`, reportDismissal)}
      AND handoff.id=steer.agent_call_id AND handoff.answer_steer_id=steer.id
      AND handoff.turn_id=steer.turn_id AND handoff.thread_id=steer.thread_id
      AND steer.author_user_id IS NULL AND steer.bot_call_id IS NULL AND steer.linked_call_id IS NULL
      AND steer.notification_call_id IS NULL AND NOT steer.background_note
      AND ${privateThreadInputs(sql, sql`handoff.thread_id`, sql`handoff.turn_id`, sql`${botId}`)}
  )`;
}

/** Include the initial input, steers and earlier delivery batches. A turn has one shared transcript. */
export function canReportBotTurn(
  sql: SqlClient.SqlClient,
  thread: Statement.Fragment,
  turn: Statement.Fragment,
  { requireSingleOrigin = false, includeApprovedAnswers = false, browserReturnTo = "", reportDismissal = false } = {},
) {
  // An approved bot answer can enter the asking turn through ask_user's agent-bus steer.
  // Only that exact delivery can use the answering call's origin.
  const steerCall = includeApprovedAnswers ? botCallForSteer(sql) : sql`steer.bot_call_id`;
  const answer = includeApprovedAnswers ? approvedAnswerSteer(sql) : sql``;

  const initialCall = browserReturnTo
    ? sql`coalesce(initial.bot_call_id,${browserReturnCall(sql, sql`${browserReturnTo}`, sql`initial`, reportDismissal)})`
    : sql`initial.bot_call_id`;

  return sql`NOT EXISTS (
    WITH inputs AS MATERIALIZED (SELECT (c.result->>'completion'='unavailable' OR NOT ${watchReturnGrant(sql, sql`c`, sql`t.bot_id`)}) AS send_only, i.linked_call_id,
      t.bot_id,t.conversation_id,t.slack_context_epoch,t.routine_id,
      coalesce(i.author_user_id=th.owner_user_id,false) AS owner_input,
      CASE WHEN t.id IS NULL THEN false ELSE ${sharedBotTurn(sql)} END AS shared,
      ${resetConversationScope(sql, sql`NULL`)} AS shares_private
    FROM (
      SELECT initial.thread_id,initial.author_user_id,${initialCall} AS bot_call_id,initial.linked_call_id FROM turns initial
        WHERE initial.thread_id=${thread} AND initial.id=${turn}
      UNION SELECT steer.thread_id,steer.author_user_id,${steerCall},steer.linked_call_id
        FROM turn_steers steer ${answer}
        WHERE steer.thread_id=${thread} AND steer.turn_id=${turn} AND steer.status IN ('pending','accepted','delivered')
          AND NOT ${sameAudienceNote(sql, sql`steer`)}
          ${browserReturnTo ? sql`AND NOT ${browserReturnSteer(sql, browserReturnTo, reportDismissal)}` : sql``}
          AND NOT ${inheritedChildSteer(sql)}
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
