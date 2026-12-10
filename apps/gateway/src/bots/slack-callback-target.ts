import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { projectInBotScope, readBotProjectIds } from "./project-scope.ts";
import type { BotTurn } from "./types.ts";
import { Invalid } from "../store/errors.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { sharedBotTurn, uuidPart } from "../messengers/shared-origin.ts";
import { slackChannelId, slackTimestamp } from "../messengers/slack-events.ts";
import { databaseNow, isSqlite } from "./storage.ts";
import { watchReturnGrant } from "../messengers/watch-return-grant.ts";

export interface SlackCallbackTarget {
  accountId: string;
  account: string;
  channelId: string;
  threadId: string;
  direct: boolean;
  revision: string;
}

/** A private callback can only propose a reply to the conversation that created its project thread. */
export function slackCallbackTarget(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return Effect.gen(function* () {
    if (turn.conversation_id || (!turn.client_request_id.startsWith("thread-message:") && !turn.resume_approval_id))
      return;

    const [target] = yield* sql<SlackCallbackTarget & { project: string }>`
      SELECT CAST(a.id AS TEXT) AS "accountId",a.name AS account,c.channel_id AS "channelId",
        c.thread_id AS "threadId",c.direct,CAST(a.revision AS TEXT) AS revision,th.project_id AS project
      FROM bot_turns live
      LEFT JOIN bot_approvals approval ON approval.id=live.resume_approval_id AND approval.bot_id=live.bot_id
        AND approval.parked AND approval.kind='approval' AND approval.status='approved'
        AND approval.answered_at IS NOT NULL AND approval.allowed_by_rule IS NULL
        AND live.client_request_id='parked:'||approval.id
        AND EXISTS (SELECT 1 FROM bot_tool_calls call WHERE call.id=approval.id AND call.tool->>'source'='platform'
          AND ${isSqlite(sql) ? sql`json_type(call.tool,'$.sourceSlackReply')='true'` : sql`call.tool->'sourceSlackReply'='true'::jsonb`})
      JOIN bot_turns src ON src.id=coalesce(approval.turn_id,live.id) AND src.bot_id=live.bot_id
      JOIN agent_bus_calls msg ON msg.id=${uuidPart(sql, sql`src.client_request_id`, 2)}
        AND src.client_request_id='thread-message:'||msg.id AND msg.tool='message_delegating_bot' AND msg.status='completed'
        AND msg.result->>'turn_id'=CAST(src.id AS TEXT) AND msg.result->>'bot_id'=CAST(src.bot_id AS TEXT)
      JOIN bot_messages m ON m.turn_id=src.id AND m.bot_id=src.bot_id AND m.message_key='input'
        AND m.sender_id=CAST(msg.source_thread_id AS TEXT) AND m.recipient_id=CAST(src.bot_id AS TEXT)
      JOIN bot_started_threads creator ON creator.thread_id=msg.source_thread_id AND creator.bot_id=src.bot_id
      JOIN threads th ON th.id=creator.thread_id AND th.owner_user_id=${owner}
      JOIN turns sent ON sent.id=msg.source_turn_id AND sent.thread_id=th.id AND sent.rewind_id IS NULL
      JOIN bot_tool_calls origin ON origin.id=${uuidPart(sql, sql`th.creation_request_id`, 1)}
        AND origin.tool->>'source'='platform' AND origin.tool->>'name' IN ('start_thread','fork_thread')
        AND origin.status='completed' AND origin.result->>'thread_id'=CAST(th.id AS TEXT)
      JOIN bot_turns t ON t.id=origin.turn_id AND t.bot_id=creator.bot_id
      JOIN bot_channel_conversations c ON c.id=t.conversation_id
      JOIN bot_channel_routes r ON r.id=c.route_id AND r.bot_id=t.bot_id AND r.owner_user_id=${owner}
      JOIN messenger_accounts a ON a.id=r.account_id AND a.owner_user_id=r.owner_user_id AND a.provider='slack'
      WHERE live.id=${turn.id} AND live.bot_id=${turn.bot_id} AND live.status='running'
        AND live.lease_token=${turn.lease_token} AND live.lease_until>${databaseNow(sql)}
        AND live.conversation_id IS NULL AND src.conversation_id IS NULL AND src.routine_id IS NULL
        AND th.memory_audience='conversation:'||t.bot_id||':'||c.id
        AND th.archived_at IS NULL AND th.deleted_at IS NULL AND th.moved_to IS NULL AND th.rewind_pending_id IS NULL
        AND ${botThreadConnection(sql, owner)}
        AND ${watchReturnGrant(sql, sql`origin`, sql`t.bot_id`)} AND ${sharedBotTurn(sql)}`;

    if (!target || !slackChannelId.test(target.channelId) || !slackTimestamp.test(target.threadId)) return;
    const scope = yield* readBotProjectIds(sql, owner, turn.bot_id);

    return projectInBotScope(scope, target.project) ? target : undefined;
  });
}

export function requireSlackCallbackTarget(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: BotTurn,
  requested: Pick<SlackCallbackTarget, "accountId" | "channelId" | "threadId">,
) {
  return slackCallbackTarget(sql, owner, turn).pipe(
    Effect.flatMap((target) => {
      if (!target) return Effect.fail(new Invalid("The original Slack thread is unavailable. Check the bot’s access."));

      return requested.accountId.toLowerCase() === target.accountId &&
        requested.channelId === target.channelId &&
        requested.threadId === target.threadId
        ? Effect.succeed(target)
        : Effect.fail(new Invalid("Choose the original Slack thread listed for this report."));
    }),
  );
}
