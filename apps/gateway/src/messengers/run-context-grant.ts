import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { outsideRunGrant } from "./watch-return-grant.ts";
import { privateBotRun } from "./private-bot-run.ts";
import { trustedBotRun } from "./trusted-bot-run.ts";
import { Invalid } from "../store/errors.ts";
import { isSqlite } from "./sql.ts";

/** Checkpoints for runs admitted through the outside-request grant retain that dependency across retries. */
export function markOwnerContext(sql: SqlClient.SqlClient, turnId: string) {
  const wrapped = isSqlite(sql)
    ? sql`json_object('ownerContext',json('true'),'messages',json(checkpoint))`
    : sql`jsonb_build_object('ownerContext',true,'messages',checkpoint)`;

  return sql`UPDATE bot_turns AS t SET checkpoint=${wrapped}
    WHERE t.id=${turnId} AND t.status='running' AND t.checkpoint->>'ownerContext' IS NULL
      AND ${outsideRunGrant(sql, sql`t.bot_id`)}
      AND NOT ${privateBotRun(sql)}`.pipe(Effect.asVoid);
}

/** Run the expensive source walk only for a turn which actually received grant-dependent context. */
export function currentRunContext(sql: SqlClient.SqlClient, turnId: string) {
  return sql<{
    marked: boolean;
  }>`SELECT checkpoint->>'ownerContext' IS NOT NULL AS marked FROM bot_turns WHERE id=${turnId}`.pipe(
    Effect.flatMap((rows) => (rows[0]?.marked ? currentOwnerAccess(sql, turnId) : Effect.succeed(!!rows[0]))),
  );
}

export function currentOwnerAccess(sql: SqlClient.SqlClient, turnId: string) {
  return sql`SELECT 1 FROM bot_turns t WHERE t.id=${turnId} AND ${trustedBotRun(sql)}`.pipe(
    Effect.map((rows) => rows.length > 0),
  );
}

export const lostContext = () => new Invalid("Private chat permissions for this request changed");
