import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "../store/errors.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { botThreadConnection, ownerModule } from "../store/module-access.ts";
import { finishModes, type FinishMode, type FinishScope } from "./types.ts";

function scopeProject(sql: SqlClient.SqlClient, owner: string, scope: FinishScope, id: string) {
  if (scope === "project")
    return sql<{ project: string }>`SELECT id AS project FROM projects WHERE id=${id}
      AND owner_user_id=${owner} AND archived_at IS NULL AND kind='project' AND NOT config_deleted AND ${ownerModule(sql, owner, "threads")}`;

  if (scope === "bot")
    return sql<{ project: null }>`SELECT NULL AS project FROM bots WHERE id=${id} AND owner_user_id=${owner}
      AND archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL AND ${ownerModule(sql, owner, "bots")}`;

  return sql<{ project: string }>`SELECT r.project_id AS project FROM bot_rooms r JOIN projects p ON p.id=r.project_id
    WHERE r.id=${id} AND r.owner_user_id=${owner} AND r.archived=0 AND p.owner_user_id=${owner}
      AND p.kind='project' AND NOT p.config_deleted AND p.archived_at IS NULL AND ${botThreadConnection(sql, owner)}`;
}

export function finishPolicy(sql: SqlClient.SqlClient, owner: string, scope: FinishScope, id: string) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return yield* Effect.fail(new Invalid("Finish checks require SQLite."));
    const [target] = yield* scopeProject(sql, owner, scope, id);

    if (!target) return yield* Effect.fail(new NotFound("Finish check scope not found."));

    const rows = yield* sql<{ kind: FinishScope; mode: FinishMode | "inherit"; changed_ms: number }>`
      SELECT kind,mode,changed_ms FROM finish_policies WHERE owner_user_id=${owner} AND
      ((kind=${scope} AND scope_id=${id}) OR (kind='project' AND scope_id=${target.project}))`;

    const mode = rows.find((row) => row.kind === scope)?.mode ?? (scope === "room" ? "inherit" : "off");
    const parent = rows.find((row) => row.kind === "project")?.mode;
    const ceiling = parent && parent !== "inherit" ? parent : "off";

    const effectiveMode =
      mode === "inherit" || (scope === "room" && finishModes.indexOf(mode) > finishModes.indexOf(ceiling))
        ? ceiling
        : mode;

    return { mode, effectiveMode, changedMs: Math.max(0, ...rows.map((row) => row.changed_ms)) };
  });
}

export function setFinishPolicy(sql: SqlClient.SqlClient, owner: string, scope: FinishScope, id: string, mode: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!finishModes.some((value) => value === mode) && !(scope === "room" && mode === "inherit"))
        return yield* Effect.fail(new Invalid("Choose a supported finish check policy."));
      const previous = yield* finishPolicy(sql, owner, scope, id);

      if (previous.mode === mode) return previous;
      yield* sql`INSERT INTO finish_policies(owner_user_id,kind,scope_id,mode,changed_ms)
      VALUES(${owner},${scope},${id},${mode},${Date.now()}) ON CONFLICT(owner_user_id,kind,scope_id)
      DO UPDATE SET mode=excluded.mode,changed_ms=excluded.changed_ms`;
      const current = yield* finishPolicy(sql, owner, scope, id);

      if (finishModes.indexOf(current.effectiveMode) >= finishModes.indexOf(previous.effectiveMode)) return current;
      // A later increase must never revive a job whose authorization was narrowed.
      yield* sql`UPDATE finish_checks SET state='cancelled',decision='policy_changed' WHERE owner_user_id=${owner}
      AND ((kind=${scope} AND scope_id=${id}) OR (${scope}='project' AND project_id=${id})) AND state IN ('queued','checking','reacting')`;

      return current;
    }),
  );
}
