import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { BLOCKING_THREAD_INTERACTION } from "../store/thread-select.ts";
import { DISPATCHED } from "../store/turn-select.ts";
import { desktopComputer } from "./desktop-approval.ts";
import { jsonRows } from "./storage.ts";
import { resetConversationScope } from "./reset-conversation-scope.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import type { BotTurn } from "./types.ts";

export type DelegatedThreadCounts = Pick<bots.BotDelegatedThreads, "working" | "finished">;

/** Counts and details use the same direct starts and the Threads list's blocking-input and dispatch signals. */
function delegated(sql: SqlClient.SqlClient, owner: string, botId?: string) {
  return sql`
    SELECT s.bot_id,t.owner_user_id,${botId ? sql`t.id AS thread_id,t.creation_request_id,t.updated_at,` : sql``}CASE
      WHEN t.status = 'waiting_input' OR EXISTS (
        SELECT 1 FROM interaction_requests i WHERE i.thread_id = t.id AND i.status = 'pending'
          AND (${sql.literal(BLOCKING_THREAD_INTERACTION)})
      ) THEN 'waiting'
      WHEN t.status IN ('creating', 'running') OR EXISTS (
        SELECT 1 FROM turns u WHERE u.thread_id = t.id AND u.status = 'queued'
          AND u.rewind_id IS NULL AND ${sql.literal(DISPATCHED)}
      ) THEN 'working'
      WHEN EXISTS (SELECT 1 FROM turns u WHERE u.thread_id = t.id
        AND u.status IN ('queued', 'running') AND u.rewind_id IS NULL) THEN 'queued'
      WHEN EXISTS (SELECT 1 FROM thread_items i WHERE i.thread_id = t.id
        AND i.type = 'background_task' AND i.status = 'in_progress') THEN 'background'
      WHEN t.rewind_pending_id IS NULL AND (t.status IN ('failed', 'interrupted') OR EXISTS (
        SELECT 1 FROM turns u WHERE u.thread_id = t.id
          AND u.status IN ('completed', 'failed', 'interrupted') AND u.rewind_id IS NULL
      )) THEN 'finished'
      ELSE 'idle'
    END AS state
    FROM bot_started_threads s JOIN threads t ON t.id = s.thread_id
    JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id AND p.archived_at IS NULL
    WHERE t.owner_user_id=${owner} AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
      ${botId ? sql`AND s.bot_id=${botId}` : sql``}`;
}

function ownedBots(sql: SqlClient.SqlClient, owner: string) {
  return sql`FROM bots b LEFT JOIN delegated d ON d.bot_id=b.id AND d.owner_user_id=b.owner_user_id
    WHERE b.owner_user_id=${owner} AND b.deleted_at IS NULL AND b.moved_to IS NULL
      AND ${botThreadConnection(sql, owner)}`;
}

/** Display the computer as named on the approved card, including a decision made by a saved rule.
 * The caller joins the completed creation call c to its source bot turn t. */
export function approvedDesktopOption(sql: SqlClient.SqlClient) {
  return sql`(SELECT a.rule_options->0 FROM bot_approvals a
    WHERE a.id=c.id AND a.turn_id=t.id AND a.bot_id=t.bot_id AND a.kind='approval' AND a.status='approved'
      AND (a.answered_at IS NOT NULL OR (a.allowed_by_rule->>'kind'='desktop'
        AND a.allowed_by_rule->>'targetId'=c.arguments->>'worker_id'))
      AND c.tool->>'name'='start_thread' AND c.arguments->>'required_agent_tool'='desktop'
      AND a.rule_options->0->>'kind'='desktop' AND a.rule_options->0->>'targetId'=c.arguments->>'worker_id')`;
}

export function approvedComputer(option: JsonValue | null) {
  return option ? desktopComputer(fromJson(bots.BotApprovalRuleSchema, option)) : "";
}

const pageSize = 20;

export function listDelegatedThreads(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return Effect.gen(function* () {
    if (!isUuid(botId)) return yield* Effect.fail(new Invalid("Invalid bot ID"));

    // Keep an owned bot with no starts distinguishable from a missing or foreign bot.
    const rows = yield* sql<{ thread_id: string | null; state: string | null; desktop: JsonValue | null }>`
      WITH delegated AS MATERIALIZED (${delegated(sql, owner, botId)})
      SELECT d.thread_id,d.state, (SELECT ${approvedDesktopOption(sql)}
        FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=b.id
        WHERE ${isSqlite(sql) ? sql`c.id` : sql`CAST(c.id AS TEXT)`}=d.creation_request_id
          AND c.status='completed' AND c.tool->>'source'='platform' AND c.result->>'thread_id'=CAST(d.thread_id AS TEXT)
      ) AS desktop ${ownedBots(sql, owner)} AND b.id=${botId}
      ORDER BY CASE d.state WHEN 'waiting' THEN 0 WHEN 'working' THEN 1
        WHEN 'queued' THEN 2 WHEN 'background' THEN 2 ELSE 3 END,
        d.updated_at DESC,d.thread_id DESC LIMIT ${pageSize + 1}`.pipe(jsonRows(sql, "desktop"));

    if (!rows.length) return yield* Effect.fail(new NotFound("bot not found"));

    return create(bots.ListBotDelegatedThreadsResponseSchema, {
      threads: rows
        .slice(0, pageSize)
        .flatMap(({ thread_id, state, desktop }) =>
          thread_id && state ? [{ threadId: thread_id, state, desktopComputer: approvedComputer(desktop) }] : [],
        ),
      hasMore: rows.length > pageSize,
    });
  });
}

export function delegatedThreadCountRows(owner: string) {
  return SqlClient.SqlClient.use(
    (sql) => sql<DelegatedThreadCounts & { id: string }>`
        WITH delegated AS (${delegated(sql, owner)})
        SELECT CAST(b.id AS text) AS id,
          CAST(count(*) FILTER (WHERE d.state='working') AS integer) AS working,
          CAST(count(*) FILTER (WHERE d.state='finished') AS integer) AS finished
        ${ownedBots(sql, owner)}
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
