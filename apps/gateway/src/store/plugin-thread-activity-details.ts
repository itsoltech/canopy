import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { activityMessage, activityTextPrefix } from "./plugin-activity-message.ts";
import { isSqlite } from "./storage-sql.ts";

export const RECENT_ACTIVITY_EVENTS = 512;

/** Match only this actor's items. Tool arguments, results and event payloads stay in the database. */
export function readActivityTools(sql: SqlClient.SqlClient, owner: string, thread: string, nativeItem: string | null) {
  return Effect.map(
    sql<{
      item_id: string;
      name: string | null;
      status: string;
      started_at: string | null;
      finished_at: string | null;
    }>`WITH scoped AS MATERIALIZED (
      SELECT id, last_seq FROM threads
      WHERE id = ${thread} AND owner_user_id = ${owner} AND deleted_at IS NULL AND moved_to IS NULL
    ), call_candidates AS (
      SELECT i.thread_id, i.item_id, i.type, i.status, i.first_seq, i.last_seq, 1 AS running FROM scoped t
      JOIN thread_items i ON i.thread_id = t.id
      LEFT JOIN turns u ON u.id = i.turn_id
      WHERE i.parent_item_id IS ${nativeItem} AND i.status = 'in_progress'
        AND u.rewind_id IS NULL
        AND i.type IN ('tool_call', 'agent_bus_call', 'command_execution', 'file_change', 'web_search')
      UNION ALL
      SELECT i.thread_id, i.item_id, i.type, i.status, i.first_seq, i.last_seq, 0 AS running FROM scoped t
      CROSS JOIN thread_events e ON e.thread_id = t.id AND e.seq > max(0, t.last_seq - ${RECENT_ACTIVITY_EVENTS})
      CROSS JOIN thread_items i ON i.thread_id = e.thread_id AND i.item_id = e.item_id AND i.last_seq = e.seq
      LEFT JOIN turns u ON u.id = i.turn_id
      WHERE i.parent_item_id IS ${nativeItem} AND i.status IN ('completed', 'failed', 'declined', 'interrupted')
        AND u.rewind_id IS NULL
        AND i.type IN ('tool_call', 'agent_bus_call', 'command_execution', 'file_change', 'web_search')
    ), calls AS MATERIALIZED (
      SELECT * FROM call_candidates ORDER BY running DESC, last_seq DESC, item_id LIMIT 4
    )
    SELECT i.item_id,
      CASE i.type
        WHEN 'tool_call' THEN substr(source.content -> 'toolCall' ->> 'name', 1, 128)
        WHEN 'agent_bus_call' THEN substr(source.content -> 'agentBusCall' ->> 'toolName', 1, 128)
        ELSE i.type
      END AS name,
      CASE i.status
        WHEN 'in_progress' THEN 'running'
        WHEN 'completed' THEN
          CASE WHEN coalesce(source.content -> 'toolCall' ->> 'isError',
            source.content -> 'agentBusCall' ->> 'isError') = 1 THEN 'failed' ELSE 'completed' END
        WHEN 'failed' THEN 'failed'
        ELSE 'cancelled'
      END AS status,
      CASE WHEN a.kind = 'item_started' THEN a.occurred_at END AS started_at,
      CASE WHEN i.running = 0 THEN b.occurred_at END AS finished_at
    FROM calls i
    JOIN thread_items source ON source.thread_id = i.thread_id AND source.item_id = i.item_id
    LEFT JOIN thread_events a ON a.thread_id = i.thread_id AND a.seq = i.first_seq
    LEFT JOIN thread_events b ON b.thread_id = i.thread_id AND b.seq = i.last_seq
    ORDER BY i.running DESC, i.last_seq DESC, i.item_id`,
    (rows) =>
      rows.map((row) =>
        create(ui.PluginActivityToolSchema, {
          id: row.item_id,
          name: row.name || "tool",
          status: row.status,
          startedAt: row.started_at ?? "",
          finishedAt: row.finished_at ?? "",
        }),
      ),
  );
}

function localBotOrigin(sql: SqlClient.SqlClient, callId: Statement.Fragment) {
  return sql`(${callId} IS NULL OR EXISTS (SELECT 1 FROM bot_tool_calls c
    JOIN bot_turns source ON source.id = c.turn_id
    JOIN bots b ON b.id = source.bot_id
    WHERE c.id = ${callId} AND NOT c.linked_remote AND b.owner_user_id = t.owner_user_id
      AND source.conversation_id IS NULL AND source.slack_context_epoch IS NULL
      AND source.remote_recipient_ref IS NULL AND source.exchange_id IS NULL AND source.reply_to_bot_id IS NULL))`;
}

function visibleReplyTurn(sql: SqlClient.SqlClient, turn: Statement.Fragment) {
  return sql`${turn}.id IS NOT NULL AND ${turn}.rewind_id IS NULL AND ${turn}.withdrawn IS NULL
    AND ${turn}.trigger NOT IN ('linked_agent', 'advisor_review') AND ${localBotOrigin(sql, sql`${turn}.bot_call_id`)}
    AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.thread_id = t.id AND s.turn_id = ${turn}.id
      AND s.status IN ('accepted', 'delivered')
      AND (s.linked_call_id IS NOT NULL OR NOT ${localBotOrigin(sql, sql`s.bot_call_id`)}))`;
}

function visibleReplies(sql: SqlClient.SqlClient) {
  const textType = isSqlite(sql)
    ? sql`json_type(i.content, '$.agentMessage.text') = 'text'`
    : sql`jsonb_typeof(i.content -> 'agentMessage' -> 'text') = 'string'`;

  return sql`i.type = 'agent_message' AND i.status = 'completed' AND ${textType}
    AND trim(i.content -> 'agentMessage' ->> 'text') <> ''
    AND t.remote_parent_ref IS NULL AND t.memory_audience NOT LIKE 'conversation:%'
    AND ${visibleReplyTurn(sql, sql`u`)}
    AND (i.parent_item_id IS NULL OR EXISTS (SELECT 1 FROM thread_items p
      JOIN turns parent_turn ON parent_turn.id = p.turn_id
      WHERE p.thread_id = t.id AND p.item_id = i.parent_item_id AND p.type = 'subagent'
        AND ${visibleReplyTurn(sql, sql`parent_turn`)}))`;
}

export function readActivityMessages(
  sql: SqlClient.SqlClient,
  owner: string,
  thread: string,
  nativeItem: string | null,
  textScope?: Statement.Fragment,
) {
  const text = textScope ? activityTextPrefix(sql, sql`i.content -> 'agentMessage' ->> 'text'`) : sql`NULL`;

  const scope = textScope
    ? sql`${textScope} AND ${visibleReplies(sql)}`
    : sql`i.type IN ('user_message', 'agent_message')`;

  return Effect.map(
    sql<{ item_id: string; role: string; created_at: string; text_prefix: string | Uint8Array | null }>`
      SELECT i.item_id, CASE i.type WHEN 'user_message' THEN 'user' ELSE 'agent' END AS role,
        first_event.occurred_at AS created_at, ${text} AS text_prefix
      FROM threads t
      CROSS JOIN thread_events e ON e.thread_id = t.id AND e.seq > max(0, t.last_seq - ${RECENT_ACTIVITY_EVENTS})
      CROSS JOIN thread_items i ON i.thread_id = e.thread_id AND i.item_id = e.item_id AND i.last_seq = e.seq
      JOIN thread_events first_event ON first_event.thread_id = i.thread_id AND first_event.seq = i.first_seq
      LEFT JOIN turns u ON u.id = i.turn_id
      WHERE t.id = ${thread} AND t.owner_user_id = ${owner} AND t.deleted_at IS NULL AND t.moved_to IS NULL
        AND i.parent_item_id IS NOT DISTINCT FROM ${nativeItem} AND u.rewind_id IS NULL AND ${scope}
      ORDER BY e.seq DESC LIMIT 2`,
    (rows) => rows.map((row) => activityMessage(row.item_id, row.role, row.created_at, row.text_prefix)),
  );
}

export function readActivityUsage(sql: SqlClient.SqlClient, owner: string, thread: string) {
  return Effect.map(
    sql<{ input_tokens: string | null; output_tokens: string | null; cached_input_tokens: string | null }>`
      SELECT CAST(turn.usage ->> 'inputTokens' AS TEXT) AS input_tokens,
        CAST(turn.usage ->> 'outputTokens' AS TEXT) AS output_tokens,
        CAST(turn.usage ->> 'cachedInputTokens' AS TEXT) AS cached_input_tokens
      FROM threads t JOIN turns turn ON turn.thread_id = t.id
      WHERE t.id = ${thread} AND t.owner_user_id = ${owner} AND t.deleted_at IS NULL AND t.moved_to IS NULL
        AND turn.usage IS NOT NULL AND turn.rewind_id IS NULL
      ORDER BY turn.ordinal DESC LIMIT 1`,
    ([row]) =>
      row &&
      create(ui.PluginActivityUsageSchema, {
        inputTokens: BigInt(row.input_tokens ?? "0"),
        outputTokens: BigInt(row.output_tokens ?? "0"),
        cachedInputTokens: BigInt(row.cached_input_tokens ?? "0"),
      }),
  );
}
