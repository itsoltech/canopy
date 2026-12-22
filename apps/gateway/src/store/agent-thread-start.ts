import type { AgentBusArgs } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { insertCall, queueTurn } from "./agent-bus-queries.ts";
import { busPermissionMode, type CallSource } from "./agent-bus-types.ts";
import type { ThreadRow } from "./rows.ts";

export function recordAgentStart(
  source: CallSource,
  caller: ThreadRow,
  args: AgentBusArgs["start_thread"],
  hops: number,
  row: ThreadRow,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const notify = args.notify ?? true;

    yield* insertCall(sql, { source, tool: "start_thread", args, status: "completed", hops, notify });

    const note = `[canopy] Task from the thread "${caller.title}" (thread_id: ${caller.id}).`;

    const turn = yield* queueTurn(sql, {
      threadId: row.id,
      input: { note, message: args.prompt },
      trigger: "agent_bus",
      callId: source.callId,
      hops,
    });

    const result = {
      thread_id: row.id,
      turn_id: turn.id,
      project_id: row.project_id,
      workspace_id: row.workspace_id ?? "",
      worker_id: row.worker_id ?? "",
      provider: `${row.provider}/${row.provider_profile_id ?? "native"}`,
      model: row.settings.model ?? "",
      permission_mode: busPermissionMode(row.settings.permissionMode),
      note: notify
        ? "The first turn reports back automatically. Continue other work or use wait_threads if blocked."
        : "Automatic reports are off. Use wait_threads when you need the result.",
    };

    yield* sql`UPDATE agent_bus_calls SET target_thread_id = ${row.id}, target_turn_id = ${turn.id},
      result = ${JSON.stringify(result)} WHERE id = ${source.callId}`;
  });
}
