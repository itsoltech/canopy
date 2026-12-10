import type { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ThreadRow } from "./rows.ts";
import { rowLock } from "./storage-sql.ts";

export function saveWorktreePlacement(pending: ThreadRow, request: ui.CreateThreadRequest) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const workspace = yield* sql`SELECT pw.id FROM project_workspaces pw
        JOIN projects p ON p.id=pw.project_id JOIN workers w ON w.id=pw.worker_id
        WHERE pw.id=${pending.workspace_id} AND p.id=${pending.project_id}
          AND p.owner_user_id=${pending.owner_user_id} AND p.archived_at IS NULL AND pw.archived_at IS NULL
          AND (w.owner_user_id IS NULL OR w.owner_user_id=${pending.owner_user_id})
          AND w.archived_at IS NULL AND w.revoked_at IS NULL ${rowLock(sql, sql`FOR SHARE OF p`)}`;

    if (!workspace.length) return [];

    return yield* sql`UPDATE threads SET cwd=${request.cwd}, worktree_id=${request.worktreeId},
          preparation_fingerprint=NULL, status_detail=NULL
        WHERE id=${pending.id} AND owner_user_id=${pending.owner_user_id}
          AND preparation_fingerprint=${pending.preparation_fingerprint} AND status='creating'
          AND archived_at IS NULL AND deleted_at IS NULL RETURNING id`;
  });
}

export function recordPreparationFailure(pending: ThreadRow, detail: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql`UPDATE threads SET status=CASE WHEN archived_at IS NULL THEN 'failed' ELSE 'archived' END,
        status_detail=${detail} WHERE id=${pending.id} AND owner_user_id=${pending.owner_user_id}
        AND preparation_fingerprint=${pending.preparation_fingerprint} RETURNING id`;
  });
}

export function interruptPendingPreparations(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE threads SET status=CASE WHEN archived_at IS NULL THEN 'failed' ELSE 'archived' END,
        status_detail='Canopy restarted during thread preparation. Return to your draft to try again.'
        WHERE owner_user_id=${owner} AND preparation_fingerprint IS NOT NULL AND status_detail IS NULL`;
  });
}
