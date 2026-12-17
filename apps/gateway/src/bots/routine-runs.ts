import { create, fromJson } from "@bufbuild/protobuf";
import { timestampFromDate, TimestampSchema } from "@bufbuild/protobuf/wkt";
import { bots } from "@canopy/contracts";
import { classifyFailure, redactCredentials, type FailureCode } from "@canopy/domain/failures";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { activityLabel } from "../messengers/bot-activity.ts";
import { Invalid } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";
import { botOperationResultSql, classifyBotOperation } from "./operation-outcome.ts";
import { botTime, isSqlite, jsonObjectFunction, jsonRows, uuidSet } from "./storage.ts";
import type { ToolSpec, ToolResult } from "./types.ts";

const pageSize = 20;
const summaryLimit = 4000;

type Routine = { id: string; bot_id: string };

type ActionTool = Pick<ToolSpec, "name" | "source" | "serverName" | "remoteName" | "readOnly">;

interface Run {
  id: string;
  client_request_id: string;
  status: string;
  created_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  reply: string | null;
  error_code: string | null;
}

interface Action {
  turn_id: string;
  tool: ActionTool;
  status: string;
  result: ToolResult;
  approval: string | null;
  parked: boolean | null;
}

function actionStatus(call: Action, terminal: boolean) {
  if (call.approval === "pending") return "waiting";

  if (call.approval === "discarded") return "denied";

  if (call.approval === "expired") return "expired";

  if (call.parked && call.approval === "approved") return call.tool.name === "ask_user" ? "completed" : "approved";

  if (call.status !== "completed") {
    if (terminal || call.status === "interrupted") return "interrupted";

    return call.status === "pending" ? "queued" : "running";
  }

  const outcome = classifyBotOperation(call.tool, call.status, call.result);

  if (outcome === "read" || outcome === "performed") return "completed";

  return outcome === "parked" ? "unknown" : outcome;
}

// Never include arguments, returned content, or approval prompts in the wire response.
function runActions(sql: SqlClient.SqlClient, routine: Routine, runs: Run[]) {
  // Tool calls have no timestamp. The gateway assigns UUIDv7 IDs when it plans each call.
  const ids = runs.map((r) => r.id);

  return sql<Action>`SELECT c.turn_id, c.status, a.status AS approval, a.parked,
    ${jsonObjectFunction(sql)}('name',c.tool->>'name','source',c.tool->>'source',
      'readOnly',c.tool->'readOnly','serverName',c.tool->>'serverName','remoteName',c.tool->>'remoteName') AS tool,
    ${botOperationResultSql(sql)} AS result
    FROM bot_tool_calls c LEFT JOIN bot_approvals a ON a.id=c.id AND a.turn_id=c.turn_id AND a.bot_id=${routine.bot_id}
    WHERE c.turn_id IN (${uuidSet(sql, ids)}) AND c.tool->>'name' IS NOT NULL
    ORDER BY c.turn_id,c.id`.pipe(jsonRows(sql, "tool", "result"));
}

// Both the original array and the owner-context envelope contain prior chat and tool results.
// Project only the last assistant reply without tool calls, and only from a successfully ended turn.
function finalReply(sql: SqlClient.SqlClient) {
  const messages = sql`coalesce(t.checkpoint->'messages',t.checkpoint)`;
  const last = isSqlite(sql) ? sql`${messages}->'$[#-1]'` : sql`${messages}-> -1`;
  const text = isSqlite(sql) ? sql`json_type(${last},'$.text')='text'` : sql`jsonb_typeof(${last}->'text')='string'`;

  return sql`CASE WHEN t.status='completed' AND ${last}->>'role'='assistant'
    AND coalesce(${last}->>'calls','[]')='[]' AND ${text}
    THEN substr(${last}->>'text',1,${summaryLimit + 1}) END`;
}

const failures: Partial<Record<FailureCode, string>> = {
  auth_required: "The provider rejected the login.",
  model_unavailable: "The model was unavailable.",
  usage_limit: "The bot reached a usage limit.",
  network: "The connection to the provider failed.",
  stream_cut_off: "The reply ended early.",
  provider_unavailable: "The provider was unavailable.",
  provider_disabled: "The provider was disabled.",
  policy_rejection: "The provider blocked the request.",
};

function summary(run: Run) {
  if (run.status === "failed")
    return failures[classifyFailure("", run.error_code ?? "")] ?? "The bot couldn’t finish this run.";

  const text = redactCredentials(run.reply ?? "").trim();

  return text.length > summaryLimit ? text.slice(0, summaryLimit - 1).replace(/\p{Surrogate}$/u, "") + "…" : text;
}

const at = (date: Date | string) => (date instanceof Date ? timestampFromDate(date) : fromJson(TimestampSchema, date));

export function routineRuns(
  sql: SqlClient.SqlClient,
  routine: Routine,
  before: string,
  phrase: (tool: ActionTool) => string,
) {
  return Effect.gen(function* () {
    const invalid = () => Effect.fail(new Invalid("Invalid routine history cursor"));

    if (before && !isUuid(before)) return yield* invalid();

    // Look up the cursor in this routine. Preserve the full database precision across page boundaries.
    const cursor = before
      ? (yield* sql<{ at: string }>`SELECT CAST(created_at AS TEXT) AS at FROM bot_turns
      WHERE bot_id=${routine.bot_id} AND routine_id=${routine.id} AND id=${before}`)[0]
      : undefined;

    if (before && !cursor) return yield* invalid();

    const rows = yield* sql<Run>`SELECT t.id,t.client_request_id,t.status,t.created_at,t.finished_at,
      m.created_at AS started_at, ${finalReply(sql)} AS reply,
      coalesce(nullif(h.error_class,''),h.error_code) AS error_code
      FROM (SELECT id FROM bot_turns WHERE bot_id=${routine.bot_id} AND routine_id=${routine.id}
        ${cursor ? sql`AND (created_at,id)<(${botTime(sql, cursor.at)},${before})` : sql``}
        ORDER BY created_at DESC,id DESC LIMIT ${pageSize + 1}) page
      JOIN bot_turns t ON t.id=page.id
      LEFT JOIN bot_messages m ON m.turn_id=t.id AND m.bot_id=t.bot_id AND m.message_key='activity:routine-started'
      LEFT JOIN bot_harness_turns h ON h.turn_id=t.id AND h.bot_id=t.bot_id AND t.status='failed'
      ORDER BY t.created_at DESC,t.id DESC`;

    const page = rows.slice(0, pageSize);
    const calls = page.length ? yield* runActions(sql, routine, page) : [];
    const byTurn = Map.groupBy(calls, (c) => c.turn_id);

    const runs = page.map((row) => {
      const actions = (byTurn.get(row.id) ?? []).map((call) =>
        create(bots.BotRoutineActionSchema, {
          label:
            call.tool.name === "ask_user" ? "Asking you a question" : activityLabel(phrase(call.tool)).slice(0, 120),
          status: actionStatus(call, !!row.finished_at),
        }),
      );

      const waiting =
        actions.some((a) => a.status === "waiting") && (row.status === "completed" || row.status === "running");

      return create(bots.BotRoutineRunSchema, {
        id: row.id,
        createdAt: at(row.created_at),
        startedAt: row.started_at ? at(row.started_at) : undefined,
        finishedAt: row.finished_at ? at(row.finished_at) : undefined,
        status: waiting ? "waiting" : row.status,
        followUp: !row.client_request_id.startsWith(`routine:${routine.id}:`),
        summary: summary(row),
        actions,
      });
    });

    return create(bots.ListBotRoutineRunsResponseSchema, {
      runs,
      nextBefore: rows.length > pageSize ? runs.at(-1)!.id : "",
    });
  });
}
