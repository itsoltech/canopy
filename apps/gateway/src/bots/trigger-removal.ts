import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { bots } from "@canopy/contracts";
import { stopRoutine } from "./routine-activity.ts";
import { databaseNow } from "./storage.ts";
import { localProjectVisible } from "./trigger-scopes.ts";
import type { botQueue } from "./store-queue.ts";
import type { BotRow } from "./types.ts";

/** Callers hold the bot lock so no batch can start between removal and cancellation. */
export function removeTrigger(sql: SqlClient.SqlClient, id: string, reason: string) {
  return Effect.gen(function* () {
    yield* sql`UPDATE bot_routines SET deleted_at=${databaseNow(sql)}, updated_at=${databaseNow(sql)}, enabled=false,
      revision=revision+1 WHERE id=${id}`;
    yield* sql`DELETE FROM bot_trigger_scopes WHERE trigger_id=${id}`;
    yield* sql`UPDATE bot_trigger_batches SET status='dropped', reason=${reason}, closed_at=${databaseNow(sql)}
      WHERE trigger_id=${id} AND status='open'`;
    yield* stopRoutine(sql, id);
  });
}

/** On a project scope write, remove only subscriptions to threads the bot can no longer read. */
export function removeRevokedThreadSubscriptions(
  sql: SqlClient.SqlClient,
  enqueue: ReturnType<typeof botQueue>["enqueue"],
  bot: BotRow,
  scope: bots.BotProjectScope,
  enabled: boolean,
) {
  return Effect.gen(function* () {
    if (scope.allProjects) return;
    const projects = scope.projectIds.map((project) => project.toLowerCase());

    const subscriptions = yield* sql<{
      id: string;
      thread: string;
    }>`SELECT r.id, lower(c.arguments->>'thread_id') AS thread
      FROM bot_routines r JOIN bot_tool_calls c ON c.id=r.id AND c.tool->>'source'='platform'
        AND c.tool->>'name'='subscribe_thread'
      LEFT JOIN threads th ON CAST(th.id AS TEXT)=lower(c.arguments->>'thread_id') AND th.owner_user_id=${bot.owner_user_id}
      WHERE r.bot_id=${bot.id} AND r.deleted_at IS NULL AND (th.id IS NULL
        OR NOT ${localProjectVisible(sql, projects, sql`th.project_id`)}) ORDER BY r.id`;

    for (const subscription of subscriptions) yield* removeTrigger(sql, subscription.id, "Project access removed");

    if (!subscriptions.length || !enabled || bot.archived_at) return;
    const removed = subscriptions.map((subscription) => subscription.thread).join(", ");

    yield* enqueue(
      bot.owner_user_id,
      bot.id,
      `Your project access changed. Canopy removed these thread subscriptions when access was revoked.\n${removed}`,
      `project-access:${bot.revision}`,
      { sender: "system", event: true, hops: 1, displayText: "Thread subscriptions removed after access changed" },
    );
  });
}
