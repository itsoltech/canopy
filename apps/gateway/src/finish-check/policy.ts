import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "../store/errors.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { ownerModule } from "../store/module-access.ts";
import { finishModes, type FinishMode, type FinishScope } from "./types.ts";

function activeScope(sql: SqlClient.SqlClient, owner: string, scope: FinishScope, id: string) {
  if (scope === "project")
    return sql`SELECT id FROM projects WHERE id=${id}
      AND owner_user_id=${owner} AND archived_at IS NULL AND kind='project' AND NOT config_deleted AND ${ownerModule(sql, owner, "threads")}`;

  if (scope === "bot")
    return sql`SELECT id FROM bots WHERE id=${id} AND owner_user_id=${owner}
      AND archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL AND ${ownerModule(sql, owner, "bots")}`;

  return sql`SELECT id FROM bot_rooms WHERE id=${id} AND owner_user_id=${owner}
    AND NOT archived AND ${ownerModule(sql, owner, "bots")}`;
}

export function finishPolicy(sql: SqlClient.SqlClient, owner: string, scope: FinishScope, id: string) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return yield* Effect.fail(new Invalid("Finish checks require SQLite."));
    const [target] = yield* activeScope(sql, owner, scope, id);

    if (!target) return yield* Effect.fail(new NotFound("Finish check scope not found."));

    const [policy] = yield* sql<{ mode: FinishMode; changed_ms: number }>`SELECT mode,changed_ms FROM finish_policies
      WHERE owner_user_id=${owner} AND kind=${scope} AND scope_id=${id}`;

    const mode = policy?.mode ?? "off";

    return { mode, effectiveMode: mode, changedMs: policy?.changed_ms ?? 0 };
  });
}

export function setFinishPolicy(sql: SqlClient.SqlClient, owner: string, scope: FinishScope, id: string, mode: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!finishModes.some((value) => value === mode))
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
      AND kind=${scope === "project" ? "thread" : scope} AND scope_id=${id} AND state IN ('queued','checking','reacting')`;

      return current;
    }),
  );
}
