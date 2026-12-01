import { textSet, jsonObjectFunction, isSqlite, databaseNow, uuidSet } from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { BOT_THREADS_DISCONNECTED } from "../store/module-access.ts";
import { threadToolNames } from "./thread-tools.ts";

/** Run in the preference transaction so old watches and approval cards cannot revive on re-enable. */
export function disconnectBotThreads(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    yield* sql`UPDATE bot_thread_watches AS w SET delivered = true FROM bots b
      WHERE w.bot_id = b.id AND b.owner_user_id = ${owner} AND NOT w.delivered`;
    yield* sql`UPDATE computer_agent_calls SET report_status = 'dropped' WHERE owner_user_id = ${owner}
      AND report_status = 'pending' AND actor_kind <> coalesce(target_kind, 'thread')`;

    const expired = yield* sql<{
      id: string;
      turn_id: string;
      bot_id: string;
    }>`UPDATE bot_approvals AS a SET status='expired',
      answered_at=${databaseNow(sql)} FROM bot_tool_calls c,bots b
      WHERE a.id = c.id AND b.id = a.bot_id AND b.owner_user_id = ${owner}
        AND a.status = 'pending' AND c.tool ->> 'source' = 'platform'
        AND (c.tool ->> 'name' IN (${textSet(sql, [...threadToolNames])})
          OR (c.tool ->> 'name' = 'cancel_schedule' AND NOT EXISTS (SELECT 1 FROM bot_wakeups w
              WHERE w.bot_id = b.id AND CAST(w.id AS TEXT) = c.arguments ->> 'schedule_id')))
      RETURNING ${isSqlite(sql) ? sql`id,turn_id,bot_id` : sql`a.id,a.turn_id,a.bot_id`}`;

    if (!expired.length) return;
    yield* sql`UPDATE bot_tool_calls SET status='interrupted', result=${jsonObjectFunction(sql)}('error', CAST(${BOT_THREADS_DISCONNECTED} AS TEXT))
      WHERE status='pending' AND id IN (${uuidSet(
        sql,
        expired.map((r) => r.id),
      )})`;
    yield* sql`UPDATE bot_turns SET status='queued' WHERE status='waiting' AND id IN (${uuidSet(
      sql,
      expired.map((r) => r.turn_id),
    )})`;
    yield* sql`UPDATE bots SET revision=revision+1, updated_at=${databaseNow(sql)}
      WHERE owner_user_id=${owner} AND id IN (${uuidSet(
        sql,
        expired.map((r) => r.bot_id),
      )})`;
  });
}
