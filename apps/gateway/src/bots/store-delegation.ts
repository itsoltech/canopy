import type { bots } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { BLOCKING_THREAD_INTERACTION } from "../store/thread-select.ts";
import { DISPATCHED } from "../store/turn-select.ts";
import { resetConversationScope } from "./reset-conversation-scope.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import type { BotTurn } from "./types.ts";

export type DelegatedThreadCounts = Pick<bots.BotDelegatedThreads, "working" | "finished">;

/** One current state per retained thread, using the same start and blocking-input signals as the Threads list. */
export function delegatedThreadCountRows(owner: string) {
  return SqlClient.SqlClient.use(
    (sql) => sql<DelegatedThreadCounts & { id: string }>`
        WITH delegated AS (
          SELECT s.bot_id,t.owner_user_id,CASE
            WHEN t.status = 'waiting_input' OR EXISTS (
              SELECT 1 FROM interaction_requests i WHERE i.thread_id = t.id AND i.status = 'pending'
                AND (${sql.literal(BLOCKING_THREAD_INTERACTION)})
            ) THEN NULL
            WHEN t.status IN ('creating', 'running') OR EXISTS (
              SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued'
                AND u.rewind_id IS NULL AND ${sql.literal(DISPATCHED)}
            ) THEN 'working'
            WHEN t.rewind_pending_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id
                AND u.status IN ('queued', 'running') AND u.rewind_id IS NULL)
              AND NOT EXISTS (SELECT 1 FROM thread_items i WHERE i.thread_id = t.id
                AND i.type = 'background_task' AND i.status = 'in_progress')
              AND (t.status IN ('failed', 'interrupted') OR EXISTS (
                SELECT 1 FROM turns u WHERE u.thread_id = t.id
                  AND u.status IN ('completed', 'failed', 'interrupted') AND u.rewind_id IS NULL
              )) THEN 'finished'
          END AS state
          FROM bot_started_threads s JOIN threads t ON t.id = s.thread_id
          WHERE t.owner_user_id=${owner} AND t.archived_at IS NULL AND t.deleted_at IS NULL
        )
        SELECT CAST(b.id AS text) AS id,
          CAST(count(*) FILTER (WHERE d.state='working') AS integer) AS working,
          CAST(count(*) FILTER (WHERE d.state='finished') AS integer) AS finished
        FROM bots b LEFT JOIN delegated d ON d.bot_id=b.id AND d.owner_user_id=b.owner_user_id
        WHERE b.owner_user_id = ${owner} AND b.deleted_at IS NULL AND b.moved_to IS NULL
          AND ${botThreadConnection(sql, owner)}
        GROUP BY b.id`,
  ).pipe(
    Effect.map(
      (rows): ReadonlyMap<string, DelegatedThreadCounts> =>
        new Map(rows.map(({ id, working, finished }) => [id, { working, finished }])),
    ),
    queryFamily("overview.feeds"),
    queryRpc,
  );
}

/** Match the actual creation call, including delegations made before messenger sources shared a conversation. */
export function sharedDelegatedThreadIds(owner: string, turn: BotTurn, threadId?: string, ordinaryOnly = false) {
  return SqlClient.SqlClient.use((sql) => {
    const shared = sharedBotTurn(
      sql,
      ordinaryOnly ? sql`coalesce(call.tool->>'returnAuthority','')<>'owner'` : undefined,
    );

    return sql<{ id: string }>`SELECT th.id FROM bot_started_threads started
      JOIN threads th ON th.id=started.thread_id
      JOIN bot_tool_calls c ON c.id=${
        isSqlite(sql)
          ? sql`th.creation_request_id`
          : sql`CASE WHEN pg_input_is_valid(th.creation_request_id,'uuid') THEN th.creation_request_id::uuid END`
      } AND c.tool->>'source'='platform'
        AND c.tool->>'name' IN ('start_thread','fork_thread')
      JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=started.bot_id
      WHERE started.bot_id=${turn.bot_id} AND th.owner_user_id=${owner}
        AND th.deleted_at IS NULL AND th.moved_to IS NULL
        AND (t.conversation_id IS NULL OR th.memory_audience<>'')
        AND ${threadId === undefined ? sql`TRUE` : sql`th.id=${threadId}`}
        AND EXISTS(SELECT 1 FROM bot_turns t WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id}
          AND t.status='running' AND t.lease_token=${turn.lease_token} AND t.lease_until>${databaseNow(sql)}
          AND ${shared})
        AND ${resetConversationScope(sql, sql`${turn.conversation_id ?? null}`)} AND ${shared}`;
  }).pipe(Effect.map((rows) => rows.map(({ id }) => id)));
}
