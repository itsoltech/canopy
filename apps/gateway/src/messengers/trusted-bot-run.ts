import type { SqlClient, Statement } from "effect/sql";
import { admittedExchangeInput, exchangeParent } from "./exchange-origin.ts";
import { provenBotRun } from "./private-bot-run.ts";
import { admittedMessengerInput } from "./shared-origin.ts";
import { outsideRunGrant } from "./watch-return-grant.ts";

/** The caller scopes bot_turns t to its owner and fences live actions. Only a stored JSON boolean enables external runs. */
export function trustedBotRun(sql: SqlClient.SqlClient, delegationAccess?: Statement.Fragment, lockExchange = false) {
  const external = sql`t.handoff_configuration IS NULL AND NOT t.reaction_input AND t.routine_id IS NULL
    AND CASE WHEN t.conversation_id IS NOT NULL THEN t.hops=0 AND t.reply_to_bot_id IS NULL
      AND t.remote_recipient_ref IS NULL AND t.exchange_id IS NULL AND ${admittedMessengerInput(sql)}
    WHEN t.exchange_id IS NOT NULL AND t.slack_context_epoch IS NULL THEN ${admittedExchangeInput(sql, lockExchange)}
    ELSE false END`;

  // Read the current grant once for the head and all of its same-bot ancestors.
  return sql`(WITH permissions AS MATERIALIZED (SELECT ${outsideRunGrant(sql, sql`t.bot_id`)} AS enabled)
    SELECT ${provenBotRun(sql, delegationAccess, {
      enabled: sql`permissions.enabled`,
      root: external,
      parent: exchangeParent(sql, lockExchange),
    })} FROM permissions)`;
}
