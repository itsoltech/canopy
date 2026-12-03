import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { jsonRows } from "../sql-values.ts";
import type { ThreadRow } from "./rows.ts";
import { rowLock } from "./storage-sql.ts";

export function sandboxWorkerVersion(workerId: string, owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{
      version: string;
    }>`SELECT CAST(c.version AS TEXT) AS version FROM worker_configs c JOIN workers w ON w.id=c.worker_id
        WHERE w.id=${workerId} AND (w.owner_user_id IS NULL OR w.owner_user_id=${owner})
          AND w.archived_at IS NULL AND w.revoked_at IS NULL`.pipe(
      Effect.map((rows) => rows[0] && BigInt(rows[0].version)),
    );
  });
}

export function sandboxCommandPlacement(
  threadId: string,
  supportsProviderSwitch: boolean,
  compatible: boolean,
  cwd: string | undefined,
  startTurnId: string | undefined,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<
      Pick<ThreadRow, "settings" | "owner_user_id" | "worker_id" | "provider" | "provider_profile_id" | "cwd"> & {
        provider_switched: boolean;
        switched: boolean;
        startedInSource: boolean;
      }
    >`
        SELECT settings,owner_user_id,worker_id,provider,provider_profile_id,cwd,
          ${
            supportsProviderSwitch
              ? sql`false`
              : sql`(threads.provider_binding_id IS NOT NULL OR EXISTS (SELECT 1 FROM thread_provider_switches s
                    WHERE s.thread_id=${threadId} AND s.state='completed'))`
          } AS provider_switched,
          CASE WHEN ${!compatible} OR cwd IS DISTINCT FROM coalesce(CAST(${cwd ?? null} AS TEXT),cwd)
            THEN EXISTS (SELECT 1 FROM turns WHERE thread_id=${threadId} AND worktree_switch_source_cwd IS NOT NULL)
            ELSE false END AS switched,
          ${
            startTurnId !== undefined && cwd !== undefined
              ? sql`CASE WHEN cwd <> ${cwd} THEN EXISTS (
            SELECT 1 FROM turns WHERE thread_id=${threadId} AND id=${startTurnId}
              AND worktree_switch_source_cwd=${cwd}) ELSE false END`
              : sql`false`
          } AS "startedInSource"
        FROM threads WHERE id=${threadId}`.pipe(
      Effect.map(jsonRows(sql, "settings")),
      Effect.map((rows) => rows[0]),
    );
  });
}

export function lockActiveSandboxThread(threadId: string, owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`SELECT id FROM threads WHERE id=${threadId} AND owner_user_id=${owner}
        AND archived_at IS NULL AND deleted_at IS NULL ${rowLock(sql)}`;
  });
}

export function settledSandboxThread(threadId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`SELECT t.id FROM threads t WHERE t.id=${threadId} AND t.runtime='worker' AND t.worker_id IS NOT NULL
        AND t.status NOT IN ('creating','running') AND t.preparation_fingerprint IS NULL AND t.rewind_pending_id IS NULL
        AND t.moved_to IS NULL
        AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.status IN ('queued','running'))
        AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id AND c.status IN ('pending','delivered'))
        AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.thread_id=t.id AND s.status IN ('pending','accepted','dropped'))
        AND NOT EXISTS (SELECT 1 FROM goals g WHERE g.thread_id=t.id AND
          (g.status NOT IN ('achieved','cancelled') OR g.native_status='active'))
        AND NOT EXISTS (SELECT 1 FROM thread_items i WHERE i.thread_id=t.id AND i.status='in_progress')
        AND NOT EXISTS (SELECT 1 FROM interaction_requests i WHERE i.thread_id=t.id AND i.status='pending')
        AND NOT EXISTS (SELECT 1 FROM import_items i WHERE i.thread_id=t.id AND i.status IN ('pending','importing'))`;
  });
}

export function completedSandboxUnload(commandId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`SELECT c.id FROM worker_commands c WHERE c.id=${commandId} AND c.status='completed'
          AND NOT EXISTS (SELECT 1 FROM worker_commands newer WHERE newer.thread_id=c.thread_id
            AND newer.kind IN ('createThread','startTurn','setGoal','rewindThread','steerTurn')
            AND (newer.created_at,newer.id) > (c.created_at,c.id))`;
  });
}
