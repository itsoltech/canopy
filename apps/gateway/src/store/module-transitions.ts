import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { enabledModules, type ModuleId } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isSqlite, rowLock } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { lockModuleChanges } from "./module-access.ts";
import { applyThreadModuleTransition } from "./thread-module-transition.ts";
import { StoreHooks, type ModuleHooks } from "./hooks.ts";

export type ModuleChange = { module: ModuleId; enabled: boolean };

export interface StoredModuleState {
  modules?: JsonValue;
  suspendedModule?: ModuleId | null;
}

export const moduleSettings = (stored: StoredModuleState) =>
  fromJson(ui.ModuleSettingsSchema, stored.modules ?? { enabled: enabledModules() }, { ignoreUnknownFields: true });

const suspended = (enabled: ModuleId[]) => enabledModules().find((module) => !enabled.includes(module)) ?? null;

export function storeModules(modules: ui.ModuleSettings) {
  return { modules: toJson(ui.ModuleSettingsSchema, modules), suspendedModule: suspended(enabledModules(modules)) };
}

/** The durable side effects and the setting commit together on each computer that applies the preference. */
function applyModuleChanges(
  sql: SqlClient.SqlClient,
  hooks: ModuleHooks,
  owner: string,
  before: ModuleId[],
  after: ModuleId[],
) {
  return Effect.gen(function* () {
    const changes: ModuleChange[] = [];

    if (before.includes("threads") && !after.includes("threads")) {
      const settings = isSqlite(sql)
        ? sql`json_set(settings, '$.threadsDisabledVersion', CAST(version AS text))`
        : sql`jsonb_set(settings, '{threadsDisabledVersion}', to_jsonb(version::text))`;

      yield* sql`UPDATE user_settings SET settings = ${settings} WHERE user_id = ${owner}`;
      yield* hooks.pauseImports(sql, owner);
    }

    for (const module of enabledModules()) {
      const enabled = after.includes(module);

      if (enabled === before.includes(module)) continue;
      changes.push({ module, enabled });

      if (module === "threads") yield* applyThreadModuleTransition(sql, owner, enabled);
      else yield* hooks.botsChanged(sql, owner, enabled);
    }

    // Disabling Bots must interrupt waiting turns before this cleanup can put them back in the queue.
    if (before.length === 2 && after.length === 1) yield* hooks.disconnectBotThreads(sql, owner);

    return changes;
  });
}

/** Older databases may already hide a module while its turns are still running. */
export function reconcileModuleChanges(
  sql: SqlClient.SqlClient,
  hooks: ModuleHooks,
  owner: string,
  stored: StoredModuleState,
  next?: ui.ModuleSettings,
) {
  return Effect.gen(function* () {
    const previous = enabledModules(moduleSettings(stored));
    const applied = enabledModules().filter((module) => module !== stored.suspendedModule);
    const changes = yield* applyModuleChanges(sql, hooks, owner, applied, previous);

    if (next) changes.push(...(yield* applyModuleChanges(sql, hooks, owner, previous, enabledModules(next))));

    return changes;
  });
}

/** Run before listeners and workers start. The local marker is atomic with cleanup, including after a crash. */
export function initializeModuleExecution(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { modules } = yield* StoreHooks;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* lockModuleChanges(sql, owner);

        const row = (yield* sql<{ settings: StoredModuleState }>`SELECT settings FROM user_settings
        WHERE user_id = ${owner} ${rowLock(sql)}`.pipe(Effect.map(jsonRows(sql, "settings"))))[0];

        if (!row) return;
        const changes = yield* reconcileModuleChanges(sql, modules, owner, row.settings);

        if (!changes.length) return;
        const marker = suspended(enabledModules(moduleSettings(row.settings)));

        const settings = isSqlite(sql)
          ? sql`json_set(settings, '$.suspendedModule', ${marker})`
          : sql`settings || ${JSON.stringify({ suspendedModule: marker })}::jsonb`;

        yield* sql`UPDATE user_settings SET settings = ${settings} WHERE user_id = ${owner}`;
      }),
    );
  });
}
