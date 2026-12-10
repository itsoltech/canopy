import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import { isSqlite, rowLock } from "./storage-sql.ts";

interface LegacyCleanup {
  thread_id: string;
  goal_id: string | null;
  tasks: string[];
  attempt: number;
  through: string;
}

export function lockLegacyCleanup(commandId: string, workerId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // A prefetched copy of a finished unload must not pause an already resumed goal.
    return (yield* sql<LegacyCleanup>`
        SELECT c.thread_id, CAST(t.last_seq AS TEXT) AS through, coalesce(CAST(c.result->>'attempt' AS INTEGER),0) AS attempt,
          (SELECT g.id FROM goals g WHERE g.thread_id = t.id AND t.provider = 'codex'
            AND t.provider_thread_id IS NOT NULL AND (g.resume_after_module_enable OR
              (g.status = 'paused' AND g.native_status = 'active')) ORDER BY g.created_at DESC LIMIT 1) AS goal_id,
          ${isSqlite(sql) ? sql`(SELECT json_group_array(i.content->'backgroundTask'->>'taskId')` : sql`ARRAY(SELECT i.content->'backgroundTask'->>'taskId'`} FROM thread_items i
            WHERE i.thread_id = t.id AND i.type = 'background_task' AND i.status = 'in_progress'
              AND i.content->'backgroundTask'->>'taskId' <> '') AS tasks
        FROM worker_commands c JOIN threads t ON t.id = c.thread_id WHERE c.id = ${commandId}
          AND c.worker_id = ${workerId} AND c.kind = 'unloadThread'
          AND c.status IN ('pending','delivered') AND t.archived_at IS NULL AND t.deleted_at IS NULL
        ${rowLock(sql, sql`FOR UPDATE OF c`)}`.pipe(Effect.map(jsonRows(sql, "tasks"))))[0];
  });
}

export function advanceCleanupAttempt(commandId: string, attempt: number) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`UPDATE worker_commands SET result=${JSON.stringify({ attempt: attempt + 1 })}
        WHERE id=${commandId} AND status IN ('pending','delivered')
          AND coalesce(CAST(result->>'attempt' AS INTEGER),0)=${attempt}`;
  });
}
