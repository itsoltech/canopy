import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { SqlClient } from "effect/sql";
import { resetConversationScope } from "../bots/reset-conversation-scope.ts";
import { sharedBotTurn } from "../bots/shared-origin.ts";
import type { BotTurn } from "../bots/types.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

/** Match the actual creation call, including delegations made before messenger sources shared a conversation. */
export async function sharedDelegatedThreads(core: GatewayCore, turn: BotTurn, threadId?: string) {
  const { actions, options } = core[coreState];

  const rows = await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql<{ id: string }>`SELECT th.id FROM bot_started_threads started
      JOIN threads th ON th.id=started.thread_id
      JOIN bot_tool_calls c ON c.id=${
        isSqlite(sql)
          ? sql`th.creation_request_id`
          : sql`CASE WHEN pg_input_is_valid(th.creation_request_id,'uuid') THEN th.creation_request_id::uuid END`
      } AND c.tool->>'source'='platform'
        AND c.tool->>'name' IN ('start_thread','fork_thread')
      JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=started.bot_id
      WHERE started.bot_id=${turn.bot_id} AND th.owner_user_id=${options.userId}
        AND th.deleted_at IS NULL AND th.moved_to IS NULL
        AND ${threadId === undefined ? sql`TRUE` : sql`th.id=${threadId}`}
        AND EXISTS(SELECT 1 FROM bot_turns t WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id}
          AND t.status='running' AND t.lease_token=${turn.lease_token} AND t.lease_until>${databaseNow(sql)}
          AND ${sharedBotTurn(sql)})
        AND ${resetConversationScope(sql, sql`${turn.conversation_id ?? null}`)} AND ${sharedBotTurn(sql)}`,
    ),
  );

  return rows.map(({ id }) => id);
}
