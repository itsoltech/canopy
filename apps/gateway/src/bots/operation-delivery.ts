import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, type AgentToolCall } from "@canopy/contracts";
import { Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { runDatabase } from "../database-runner.ts";
import { jsonRows } from "./storage.ts";
import type { HarnessTools } from "./harness-tools.ts";
import type { StoredCall } from "./types.ts";

/** Re-read only an admitted, completed receipt lookup. No write can be dispatched by a retransmitted tool name. */
export async function freshOperationResult(harness: HarnessTools, call: AgentToolCall, worker: string) {
  const active = harness.active(call.turnId);
  const { options } = harness;

  const unavailable = () =>
    create(AgentToolResultSchema, {
      callId: call.callId,
      isError: true,
      content: "This operation is unavailable in the current conversation.",
    });

  if (!active || active.abort.signal.aborted || harness.stopping()) return unavailable();

  try {
    const [stored] = await runDatabase(
      options.runtime,
      SqlClient.SqlClient.use((sql) =>
        sql<StoredCall>`SELECT c.id,c.turn_id,c.call_key,c.tool,c.arguments,c.status,NULL AS result
        FROM bot_tool_calls c JOIN bot_harness_turns h ON h.turn_id=c.turn_id
        JOIN bots b ON b.id=h.bot_id WHERE c.turn_id=${active.turn.id} AND c.call_key=${call.callId}
        AND h.worker_id=${worker} AND h.bot_id=${call.botId} AND h.outcome IS NULL AND b.owner_user_id=${options.userId}
        AND c.status='completed' AND c.tool->>'source'='platform' AND c.tool->>'name'='read_bot_operation'`.pipe(
          jsonRows(sql, "tool", "arguments"),
        ),
      ),
    );

    if (!stored) return unavailable();

    const result = await options.platform(active.turn, stored);

    if (!Predicate.hasProperty(result, "operations") || active.abort.signal.aborted) return unavailable();

    const content = JSON.stringify(result);

    return create(AgentToolResultSchema, { callId: call.callId, content, resultJson: content });
  } catch {
    return unavailable();
  }
}
