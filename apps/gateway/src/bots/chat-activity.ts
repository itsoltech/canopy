import { bots } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { botThreadConnection, ownerModule } from "../store/module-access.ts";
import { replyStreamKey } from "./harness-items.ts";
import { projectInBotScope, storedBotProjectIds } from "./project-scope.ts";
import { databaseNow } from "./storage.ts";
import type { BotRow } from "./types.ts";

/** Private owner replies and their continuations share this chat. Other bot work has its own audience. */
export function privateChatTurn(sql: SqlClient.SqlClient, turn = sql`t`) {
  return sql`${turn}.conversation_id IS NULL AND ${turn}.slack_context_epoch IS NULL AND ${turn}.routine_id IS NULL
    AND ${turn}.handoff_configuration IS NULL AND NOT ${turn}.reaction_input
    AND ${turn}.reply_to_bot_id IS NULL AND ${turn}.exchange_id IS NULL AND ${turn}.remote_recipient_ref IS NULL`;
}

function activeChatTurn(sql: SqlClient.SqlClient, bot: BotRow) {
  return sql<{ working: boolean; worker_name: string | null; typing: boolean; approval: boolean }>`SELECT
    t.status='running' AS working, worker.name AS worker_name,
    h.items->CAST(${replyStreamKey} AS TEXT) IS NOT NULL AS typing,
    EXISTS (SELECT 1 FROM bot_approvals a WHERE a.turn_id=t.id AND a.bot_id=t.bot_id
      AND a.status='pending' AND NOT a.parked) AS approval
    FROM bot_turns t LEFT JOIN bot_harness_turns h ON h.turn_id=t.id AND h.bot_id=t.bot_id
    LEFT JOIN workers worker ON worker.id=h.worker_id AND worker.owner_user_id=${bot.owner_user_id}
    WHERE t.bot_id=${bot.id} AND ${privateChatTurn(sql)} AND h.outcome IS NULL
      AND (t.status='waiting' OR (t.status='running' AND t.lease_until>${databaseNow(sql)}))
      AND ${ownerModule(sql, bot.owner_user_id, "bots")}
    ORDER BY CASE t.status WHEN 'running' THEN 0 ELSE 1 END,t.created_at,t.id LIMIT 1`;
}

function outstandingThreadProjects(sql: SqlClient.SqlClient, bot: BotRow) {
  // The retired watch and its exact target turn are independent signals. Terminal turns can
  // stop the indicator before the delivery loop runs, including when a result cannot be delivered.
  return sql<{ project_id: string }>`SELECT DISTINCT th.project_id
    FROM bot_thread_watches w JOIN bot_tool_calls c ON c.id=w.call_id
    JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=w.bot_id
    JOIN threads th ON th.id=w.target_thread_id
    JOIN turns target ON target.id=w.target_turn_id AND target.thread_id=th.id
    WHERE w.bot_id=${bot.id} AND NOT w.delivered AND ${privateChatTurn(sql)}
      AND t.status IN ('running','waiting','completed')
      AND c.status='completed' AND c.tool->>'source'='platform'
      AND c.tool->>'name' IN ('start_thread','send_message')
      AND c.result->>'thread_id'=CAST(th.id AS TEXT)
      AND coalesce(c.result->>'completion','')<>'unavailable'
      AND th.owner_user_id=${bot.owner_user_id} AND th.archived_at IS NULL AND th.deleted_at IS NULL
      AND th.rewind_pending_id IS NULL AND target.rewind_id IS NULL AND target.status IN ('queued','running')
      AND (w.target_steer_id IS NULL OR EXISTS (SELECT 1 FROM turn_steers s WHERE s.id=w.target_steer_id
        AND s.thread_id=th.id AND s.status IN ('queued','delivered')))
      AND ${botThreadConnection(sql, bot.owner_user_id)}`;
}

export function chatActivity(sql: SqlClient.SqlClient, bot: BotRow, previews: readonly bots.BotPreviewTurn[]) {
  const activity = bots.BotChatActivity;

  return Effect.gen(function* () {
    if (bot.archived_at || bot.moved_to) return activity.IDLE;

    const [turn] = yield* activeChatTurn(sql, bot);

    if (turn?.approval) return activity.WAITING_FOR_YOU;

    if (turn?.working) {
      if (
        bot.status_line === "Waiting for a worker" ||
        (turn.worker_name && bot.status_line === `Waiting for ${turn.worker_name}`)
      )
        return activity.WAITING_FOR_WORKER;

      return turn.typing ? activity.TYPING : activity.WORKING;
    }

    // A verified Desktop task can run on a linked computer or outside the bot's project scope.
    if (previews.some((turn) => turn.desktopComputer)) return activity.WAITING_FOR_THREAD_RESULT;

    const scope = storedBotProjectIds(bot.configuration);
    const projects = yield* outstandingThreadProjects(sql, bot);

    return projects.some(({ project_id }) => projectInBotScope(scope, project_id))
      ? activity.WAITING_FOR_THREAD_RESULT
      : activity.IDLE;
  });
}
