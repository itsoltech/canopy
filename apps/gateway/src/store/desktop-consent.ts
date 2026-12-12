import { AgentTool, ui, type InteractionRequest } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { DESKTOP_ELEVATION_PERMISSION } from "./desktop-elevation.ts";
import { toolEnabled } from "./device-sharing.ts";
import { Invalid } from "./errors.ts";
import { isSqlite } from "./storage-sql.ts";

export interface DesktopConsentContext {
  owner: string;
  workerId: string;
  revision: string;
}

export function desktopConsentContext(owner: string, workerId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{
      revision: string;
    }>`SELECT coalesce(capabilities->>'desktopGrantRevision','initial') AS revision
      FROM workers WHERE id=${workerId} AND owner_user_id=${owner}
        AND archived_at IS NULL AND revoked_at IS NULL
        AND ${toolEnabled(sql, sql`capabilities`, String(AgentTool.DESKTOP))}`;

    if (!row) return yield* Effect.fail(new Invalid("Desktop access changed. Request access again."));

    return { owner, workerId, revision: row.revision };
  });
}

export function desktopScopeAllowed(scope: ui.DesktopInputScope) {
  return scope === ui.DesktopInputScope.TURN || scope === ui.DesktopInputScope.THREAD;
}

// Only the live automation path can activate a decision. A stored answer alone
// (including one received while the turn switched to Read only) grants nothing.
export function rememberDesktopConsent(
  context: DesktopConsentContext,
  request: { threadId: string; turnId: string; callId: string },
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = request.callId.toLowerCase();
    const approval = { id, worker: context.workerId, revision: context.revision };

    const settings = isSqlite(sql)
      ? sql`json_set(t.settings,'$.desktopInputApproval',json(${JSON.stringify(approval)}))`
      : sql`t.settings || ${JSON.stringify({ desktopInputApproval: approval })}::jsonb`;

    const updated = yield* sql`UPDATE threads AS t SET settings=${settings}
      FROM workers w, turns u
      WHERE t.id=${request.threadId} AND t.owner_user_id=${context.owner}
        AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL
        AND u.thread_id=t.id AND u.id=${request.turnId} AND u.status='running' AND u.rewind_id IS NULL
        AND coalesce(u.permission_mode,t.settings->>'permissionMode','ASK') <> 'READ_ONLY'
        AND t.worker_id=w.id AND w.id=${context.workerId} AND w.owner_user_id=t.owner_user_id
        AND coalesce(w.capabilities->>'desktopGrantRevision','initial')=${context.revision}
        AND w.archived_at IS NULL AND w.revoked_at IS NULL
        AND ${toolEnabled(sql, sql`w.capabilities`, String(AgentTool.DESKTOP))}
      RETURNING ${isSqlite(sql) ? sql`id` : sql`t.id`}`;

    if (!updated.length) return yield* Effect.fail(new Invalid("Desktop access changed. Request access again."));
  });
}

/** Resolve only the original owner's decision, never a derived approval or a copied thread setting. */
export function desktopConsent(sql: SqlClient.SqlClient, context: DesktopConsentContext, request: InteractionRequest) {
  return Effect.gen(function* () {
    const id = sql`t.settings->'desktopInputApproval'->>'id'`;

    const [row] = yield* sql<{ scope: string; turn_id: string }>`
      SELECT q.response->>'desktopInputScope' AS scope, q.turn_id
      FROM threads t JOIN workers w ON w.id=t.worker_id
      JOIN interaction_requests q ON q.id=${isSqlite(sql) ? id : sql`(${id})::uuid`}
      WHERE t.id=${request.threadId} AND t.owner_user_id=${context.owner}
        AND w.id=${context.workerId} AND w.owner_user_id=t.owner_user_id
        AND t.settings->'desktopInputApproval'->>'worker'=CAST(w.id AS TEXT)
        AND t.settings->'desktopInputApproval'->>'revision'=${context.revision}
        AND coalesce(w.capabilities->>'desktopGrantRevision','initial')=${context.revision}
        AND q.thread_id=t.id AND q.turn_id IS NOT NULL AND q.answered_by=t.owner_user_id
        AND q.response->>'automatic' IS NULL AND q.answered_by_bot_id IS NULL AND q.status='allowed' AND q.kind='permission'
        AND q.tool_name=${DESKTOP_ELEVATION_PERMISSION}`;

    if (!row) return;
    const scope = Number(row.scope);

    if (
      scope !== ui.DesktopInputScope.THREAD &&
      (scope !== ui.DesktopInputScope.TURN || row.turn_id !== request.turnId.toLowerCase())
    )
      return;

    return { allow: true, desktopInputScope: scope, automatic: true };
  });
}
