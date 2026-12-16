import { createHash } from "node:crypto";
import type { JsonObject } from "@canopy/domain";
import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { isUuid } from "../store/uuid.ts";
import { uuidSet } from "./storage.ts";
import type { BotTurn, ToolSpec } from "./types.ts";

interface Target {
  id: string;
  title: string;
  project_id: string;
  memory_audience: string;
  latest_turn_id: string | null;
}

/** Identify the actual cascade and work that deletion would stop. Store only its digest on the call. */
export function deletionScope(sql: SqlClient.SqlClient, botId: string, id: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<Target>`SELECT t.id,t.title,t.project_id,t.memory_audience,
      (SELECT u.id FROM turns u WHERE u.thread_id=t.id ORDER BY u.ordinal DESC LIMIT 1) AS latest_turn_id
      FROM threads t JOIN bots b ON b.owner_user_id=t.owner_user_id
      WHERE b.id=${botId} AND (t.id=${id} OR t.parent_thread_id=${id}) AND t.deleted_at IS NULL
      ORDER BY t.id`;

    const root = rows.find((row) => row.id === id);

    if (!root) return;

    const ids = rows.map((row) => row.id);

    const turns = yield* sql<{ id: string }>`SELECT id FROM turns WHERE thread_id IN (${uuidSet(sql, ids)})
      AND status IN ('queued','running') ORDER BY id`;

    const schedules = yield* sql<{ id: string }>`SELECT id FROM schedules WHERE thread_id IN (${uuidSet(sql, ids)})
      AND status IN ('active','paused') ORDER BY id`;

    // Work can remain active between turns. Bind its identity, never secret values or note bodies.
    const targets = uuidSet(sql, ids);

    const pending = yield* sql<{ kind: string; ref: string }>`
      SELECT 'goal' AS kind, CAST(id AS TEXT) AS ref FROM goals WHERE thread_id IN (${targets})
        AND (status='active' OR (status='paused' AND resume_after_module_enable))
      UNION ALL SELECT 'watch', CAST(id AS TEXT) FROM pr_check_watches WHERE thread_id IN (${targets}) AND status='active'
      UNION ALL SELECT 'report', CAST(id AS TEXT) FROM agent_bus_calls WHERE notify_status='pending'
        AND (source_thread_id IN (${targets}) OR target_thread_id IN (${targets}))
      UNION ALL SELECT 'request', CAST(id AS TEXT) FROM interaction_requests WHERE thread_id IN (${targets})
        AND (status='pending' OR answer_delivery IN ('pending','consumed'))
      UNION ALL SELECT 'background', thread_id||':'||item_id FROM background_task_notes
        WHERE thread_id IN (${targets}) AND status IN ('waiting','steering')
      UNION ALL SELECT 'secret', CAST(id AS TEXT) FROM thread_secrets WHERE thread_id IN (${targets}) AND status IN ('pending','saved')
      ORDER BY kind,ref`;

    const fingerprint = createHash("sha256")
      .update(JSON.stringify([rows, turns, schedules, pending]))
      .digest("hex");

    const consequences = [];

    if (rows.length > 1) consequences.push(`Side threads to delete · ${rows.length - 1}`);

    if (turns.length) consequences.push(`Runs to stop · ${turns.length}`);

    if (schedules.length) consequences.push(`Schedules to cancel · ${schedules.length}`);

    if (pending.length) consequences.push(`Other pending items to stop · ${pending.length}`);

    return { fingerprint, root, consequences };
  });
}

export function planDeletion(sql: SqlClient.SqlClient, turn: BotTurn, tool: ToolSpec, args: JsonObject) {
  const id = args["thread_id"];

  if (tool.source !== "platform" || tool.name !== "delete_thread" || !Predicate.isString(id) || !isUuid(id))
    return Effect.succeed(tool);

  return deletionScope(sql, turn.bot_id, id.toLowerCase()).pipe(
    Effect.map((scope) => ({ ...tool, deletionScope: scope?.fingerprint ?? "missing" })),
  );
}
