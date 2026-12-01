import { rowLock, databaseNow, uuidSet } from "./storage.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { retireBotRoutes } from "../messengers/store-routes.ts";

/** Retire live references while preserving the bot, routine and conversation records for history. */
export function retireBotResources(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return Effect.gen(function* () {
    yield* sql`UPDATE bot_routines SET enabled = false, deleted_at = ${databaseNow(sql)}, next_run_at = NULL, updated_at = ${databaseNow(sql)},
      last_outcome = CASE WHEN last_outcome = 'Running' THEN 'Stopped' ELSE last_outcome END
      WHERE bot_id = ${botId} AND deleted_at IS NULL`;
    yield* sql`UPDATE bot_wakeups SET cancelled = true WHERE bot_id = ${botId} AND NOT delivered AND NOT cancelled`;

    yield* sql`UPDATE computer_agent_calls SET detached = true,
      report_status = CASE WHEN report_status = 'pending' THEN 'dropped' ELSE report_status END
      WHERE owner_user_id = ${owner} AND NOT detached AND (
        (direction = 'outgoing' AND actor_kind = 'bot' AND actor_id = ${botId})
        OR (direction = 'incoming' AND target_kind = 'bot' AND target_id = ${botId}))`;

    yield* sql`DELETE FROM bot_mcp_connections WHERE bot_id = ${botId}`;
    // Lock accounts before grants, as account deletion also removes its grants.
    yield* sql`SELECT a.id FROM connector_accounts a JOIN connector_bot_grants g ON g.account_id = a.id
      WHERE a.owner_user_id = ${owner} AND g.bot_id = ${botId} ORDER BY a.id ${rowLock(sql, sql`FOR NO KEY UPDATE OF a`)}`;

    const grants = yield* sql<{
      account_id: string;
    }>`DELETE FROM connector_bot_grants WHERE bot_id=${botId} RETURNING account_id`;

    if (grants.length)
      yield* sql`UPDATE connector_accounts SET revision=revision+1, updated_at=${databaseNow(sql)}
      WHERE owner_user_id=${owner} AND id IN (${uuidSet(
        sql,
        grants.map((g) => g.account_id),
      )})`;
    yield* retireBotRoutes(sql, owner, botId);
  });
}
