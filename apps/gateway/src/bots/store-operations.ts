import { operationRecordFingerprints } from "@canopy/domain/bot-operation-history";
import { operationHistoryKey } from "./operation-history.ts";
import { SLACK_POST_ACTION } from "../connectors/slack-post-action.ts";
import { withReadSnapshot } from "@canopy/db/sqlite-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { messagingDestinations } from "../messengers/messaging-destinations.ts";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { requireMessagingTurn } from "../messengers/messaging-turn.ts";
import { Invalid } from "../store/errors.ts";
import { botOperationResultSql, classifyBotOperation } from "./operation-outcome.ts";
import {
  operationFiles,
  operationReader,
  forwardingVisible,
  visibleConnector,
  visibleDelegation,
  visibleStartApproval,
  operationTurns,
  type OperationTurn,
} from "./operation-visibility.ts";
import { readBotProjectIds } from "./project-scope.ts";
import { isSqlite, jsonObjectFunction, jsonRows } from "./storage.ts";
import type { BotTurn, ToolSpec, ToolResult } from "./types.ts";

interface OperationPage {
  operationId?: string;
  turnId?: string;
  before?: string;
  limit: number;
}

interface ReceiptRow {
  id: string;
  turn_id: string;
  conversation_id: string | null;
  observed_at: Date | string;
  tool: Pick<ToolSpec, "name" | "source" | "readOnly" | "remoteName"> | null;
  status: string;
  result: ToolResult;
  approval: string | null;
  execution: string | null;
  thread_id: string | null;
  target_turn_id: string | null;
  work: string | null;
  report: string | null;
  run_at: Date | string | null;
  cancelled: boolean;
}

const deliveryOutcomes = new Map([
  ["sent", "performed"],
  ["pending", "accepted"],
  ["failed", "failed"],
]);

function receipt(row: ReceiptRow) {
  const base = {
    operation_id: row.id,
    turn_id: row.turn_id,
    observed_at: new Date(row.observed_at).toISOString(),
    source: row.conversation_id ?? "canopy",
  };

  if (!row.tool)
    return {
      ...base,
      tool: "messenger_reply",
      delivery: row.status,
      outcome: deliveryOutcomes.get(row.status) ?? "unknown",
    };

  let outcome = classifyBotOperation(row.tool, row.status, row.result);

  if (row.approval === "pending") outcome = "parked";
  else if (row.approval === "discarded" || row.approval === "expired") outcome = "denied";
  else if (row.approval === "approved" && outcome === "parked") outcome = "accepted";
  else if (row.run_at) outcome = "performed";
  else if (row.thread_id) outcome = "accepted";
  else if (
    row.tool.source === "mcp" &&
    ["performed", "accepted", "read"].includes(outcome) &&
    row.execution !== "completed"
  )
    outcome = "unknown";

  return {
    ...base,
    tool: row.tool.name,
    outcome,
    call_status: row.status,
    ...(row.approval && { approval: row.approval }),
    ...(row.thread_id && {
      thread_id: row.thread_id,
      ...(row.target_turn_id && { target_turn_id: row.target_turn_id }),
      target_turn_status: row.work ?? "accepted",
      report: row.report ?? "unconfirmed",
    }),
    ...(row.run_at && { run_at: new Date(row.run_at).toISOString(), cancelled: Boolean(row.cancelled) }),
  };
}

export function operationRows(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: OperationTurn,
  page: OperationPage,
  ownerAccess = false,
) {
  return receiptRows(sql, owner, turn, page, ownerAccess, "history");
}

/** Filter at the durable records before applying either page ordering or the recovery budget. */
function receiptRows(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: OperationTurn,
  page: OperationPage,
  ownerAccess: boolean,
  projection: "history" | "login",
) {
  return Effect.gen(function* () {
    const projects = yield* readBotProjectIds(sql, owner, turn.bot_id);

    if (!(yield* operationReader(sql, owner, turn, projects, ownerAccess)).length) return [];
    const rebuild = !page.operationId && !page.turnId;

    // A login checks the same private delegation IDs the owner session already saw.
    // Only the hashes leave this store in that mode. Normal reads still require owner input.
    const includeTarget =
      projection === "login"
        ? sql`true`
        : sql`EXISTS (SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
          WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND ${ownerBotInput(sql)})`;

    const matchesId = (column: "c.id" | "o.id") =>
      page.operationId
        ? sql`${sql.literal(column)}=${page.operationId}`
        : page.before
          ? sql`${sql.literal(column)}<${page.before}`
          : sql`true`;

    // The SQLite reader admits this SELECT even though the nested provenance CTE uses replace().
    const rows = yield* sql<ReceiptRow>`SELECT * FROM (${messagingDestinations(sql, owner, turn.bot_id)},
      candidates AS MATERIALIZED (
        SELECT c.turn_id FROM bot_turns t JOIN bot_tool_calls c ON c.turn_id=t.id
        WHERE t.bot_id=${turn.bot_id} AND ${page.turnId ? sql`t.id=${page.turnId}` : sql`true`}
          AND ${matchesId("c.id")} AND (c.tool->>'source'='mcp' AND
            (${!rebuild} OR coalesce(CAST(c.tool->>'readOnly' AS TEXT),'false') NOT IN ('1','true'))
            OR c.tool->>'name' IN ('schedule_wakeup','message_user','start_thread','send_message',
              'post_discord_message','post_telegram_message','post_slack_message','send_attachment',
              'edit_discord_message','edit_telegram_message','edit_slack_message')
            OR (${!rebuild} AND c.tool->>'name'='read_attachment'))
        UNION SELECT o.turn_id FROM bot_turns t JOIN messenger_outbound o ON o.turn_id=t.id
          WHERE t.bot_id=${turn.bot_id} AND ${page.turnId ? sql`t.id=${page.turnId}` : sql`true`}
          AND ${matchesId("o.id")} AND (${!rebuild} OR EXISTS (SELECT 1 FROM messenger_outbound_files f WHERE f.turn_id=o.turn_id))
      ), visible AS MATERIALIZED (${operationTurns(sql, owner, turn, projects, page.turnId, ownerAccess)}),
      visible_files AS NOT MATERIALIZED (${operationFiles(sql, owner, turn, ownerAccess)}),
      records AS (
        SELECT c.id,t.id AS turn_id,t.conversation_id,
          coalesce(callback.finished_at,u.completed_at,e.finished_at,approval.answered_at,t.finished_at,t.created_at) AS observed_at,
          ${jsonObjectFunction(sql)}('name',c.tool->>'name','source',c.tool->>'source',
            'readOnly',c.tool->'readOnly','remoteName',c.tool->>'remoteName') AS tool,
          c.status,${botOperationResultSql(sql)} AS result,approval.status AS approval,e.status AS execution,
          w.target_thread_id AS thread_id,u.status AS work,
          CASE WHEN w.target_steer_id IS NULL AND th.memory_audience='' AND t.conversation_id IS NULL
            AND u.bot_call_id=c.id AND c.result->>'turn_id'=CAST(u.id AS TEXT)
            AND ${includeTarget} THEN u.id END AS target_turn_id,
          CASE WHEN callback_outbound.status='sent' THEN 'delivered_to_conversation'
            WHEN callback.status='completed' THEN 'processed_by_bot'
            WHEN callback.id IS NOT NULL THEN 'queued_for_bot' END AS report,
          wake.run_at,wake.cancelled,CASE WHEN t.callback_request='thread:' || c.id THEN -1
            WHEN approval.status='pending' OR
            (w.call_id IS NOT NULL AND NOT w.delivered) OR
            (wake.id IS NOT NULL AND NOT wake.delivered AND NOT wake.cancelled) THEN 0 ELSE 1 END AS priority
        FROM visible t JOIN bot_tool_calls c ON c.turn_id=t.id
        LEFT JOIN bot_approvals approval ON approval.id=c.id AND approval.turn_id=t.id AND approval.bot_id=t.bot_id
        LEFT JOIN connector_executions e ON e.id=c.id AND e.bot_id=t.bot_id AND e.owner_user_id=${owner}
          AND (e.account_id || '')=c.tool->>'serverId' AND e.tool=c.tool->>'remoteName'
        LEFT JOIN bot_wakeups wake ON wake.id=c.id AND wake.bot_id=t.bot_id
        LEFT JOIN bot_thread_watches w ON w.call_id=c.id AND w.bot_id=t.bot_id
        LEFT JOIN threads th ON th.id=w.target_thread_id
        LEFT JOIN turns u ON u.id=w.target_turn_id AND u.thread_id=th.id
        LEFT JOIN bot_turns callback ON callback.bot_id=t.bot_id AND callback.client_request_id='thread:' || w.call_id
          AND callback.conversation_id IS NOT DISTINCT FROM t.conversation_id
          AND callback.hops=w.hops AND w.delivered
        LEFT JOIN messenger_outbound callback_outbound ON callback_outbound.turn_id=callback.id
          AND callback_outbound.conversation_id=callback.conversation_id
        WHERE ${matchesId("c.id")} AND (${!rebuild} OR t.id<>${turn.id})
          AND length(c.tool->>'name') BETWEEN 1 AND 128
          AND (c.tool->>'source'='mcp' AND c.tool->>'remoteName'<>${SLACK_POST_ACTION}
            OR c.arguments->'attachment_ids' IS NULL OR ${forwardingVisible(sql)})
          AND ((c.tool->>'source'='mcp' AND ${visibleConnector(sql, owner)}
            AND (${!rebuild} OR coalesce(CAST(c.tool->>'readOnly' AS TEXT),'false') NOT IN ('1','true')))
          OR (c.tool->>'source'='platform' AND (
            c.tool->>'name' IN ('schedule_wakeup','message_user')
            OR ((c.tool->>'name'='send_attachment' OR (${!rebuild} AND c.tool->>'name'='read_attachment'))
              AND EXISTS (SELECT 1 FROM visible_files f WHERE (f.id || '')=CASE c.tool->>'name'
                WHEN 'read_attachment' THEN lower(c.arguments->>'attachment_id') ELSE c.result->>'attachment_id' END))
            OR (${visibleStartApproval(sql, owner, projects)})
            OR (c.tool->>'name' IN ('start_thread','send_message') AND ${visibleDelegation(sql, owner, projects)})
            OR EXISTS (SELECT 1 FROM destinations d JOIN routes r ON r.id=d.route_id
              WHERE c.tool->>'name' IN ('post_' || r.provider || '_message','edit_' || r.provider || '_message') AND d.channel=c.arguments->>'channel'
                AND (r.account_id || '')=lower(c.arguments->>'account_id')))))
        UNION ALL
        SELECT o.id,t.id,t.conversation_id,coalesce(sent.created_at,t.finished_at,t.created_at),
          NULL,o.status,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,false,CASE WHEN o.status IN ('pending','sending') THEN 0 ELSE 1 END
        FROM visible t JOIN messenger_outbound o ON o.turn_id=t.id AND o.conversation_id=t.conversation_id
        JOIN bot_channel_conversations conv ON conv.id=o.conversation_id AND conv.channel_id=o.channel_id
        JOIN routes r ON r.id=conv.route_id AND r.account_id=o.account_id
        LEFT JOIN bot_messages sent ON sent.turn_id=t.id AND sent.bot_id=t.bot_id AND sent.message_key='activity:sent'
        WHERE NOT EXISTS (SELECT 1 FROM messenger_outbound_files attached WHERE attached.turn_id=t.id
          AND NOT EXISTS (SELECT 1 FROM visible_files f WHERE f.id=attached.attachment_id))
          AND ${matchesId("o.id")} AND (${!rebuild} OR EXISTS (SELECT 1 FROM messenger_outbound_files f WHERE f.turn_id=o.turn_id))
      ) SELECT * FROM records) receipts ORDER BY ${rebuild ? sql`priority,observed_at DESC,` : sql``}id DESC LIMIT ${page.limit + 1}`.pipe(
      jsonRows(sql, "tool", "result"),
    );

    return rows.map(receipt);
  });
}

/** The owner publishing an explicit receipt resolves it under its original conversation and current grants. */
export function sourceOperationReceipt(
  sql: SqlClient.SqlClient,
  owner: string,
  origin: OperationTurn,
  operationId: string,
) {
  return operationRows(sql, owner, origin, { operationId, limit: 1 }).pipe(
    Effect.map(([receipt]) => receipt),
    Effect.catchIf(
      (e) => e instanceof Invalid,
      () => Effect.succeed(undefined),
    ),
  );
}

export function readBotOperations(owner: string, turn: BotTurn, page: OperationPage) {
  return SqlClient.SqlClient.use((sql) =>
    withReadSnapshot(
      sql,
      Effect.gen(function* () {
        if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
        const ownerAccess = yield* requireMessagingTurn(sql, owner, turn);
        const rows = yield* operationRows(sql, owner, turn, page, ownerAccess);

        if (page.operationId && !rows.length)
          return yield* Effect.fail(new Invalid("This operation is unavailable in the current conversation."));
        const operations = rows.slice(0, page.limit);

        return {
          operations,
          page: { next_before: rows.length > operations.length ? (operations.at(-1)?.operation_id ?? null) : null },
        };
      }),
    ),
  );
}

export const operationRecovery = (
  sql: SqlClient.SqlClient,
  owner: string,
  turn: OperationTurn,
  projection: "history" | "login",
) =>
  receiptRows(sql, owner, turn, { limit: 8 }, false, projection).pipe(
    Effect.map((rows) => (rows.length ? JSON.stringify(rows.slice(0, 8)) : "")),
    Effect.catchIf(
      (e) => e instanceof Invalid,
      () => Effect.succeed(""),
    ),
    Effect.map((text) => ({
      key: operationHistoryKey(text),
      text: projection === "history" ? text : "",
      fingerprints: projection === "login" ? operationRecordFingerprints(text) : [],
    })),
  );
