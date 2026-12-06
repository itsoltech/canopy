import { isSqlite } from "../store/storage-sql.ts";
import { Effect, Result, Schema } from "effect";
import { type SqlClient } from "effect/sql";
import type { SharedHost } from "./host.ts";
import { SettingsStore } from "../store/settings.ts";
import { compareClock } from "./clock.ts";
import type { ConfigRow } from "./persistence.ts";
import { instanceIds } from "./aliases.ts";
import { receiveAgentDefaults } from "./agent-defaults.ts";
import {
  mapSettingsInstances,
  materializeSettings,
  settingsRequest,
  settingsValues,
  type SettingsJson,
} from "./settings.ts";

type SettingsRow = { settings: SettingsJson; version: string; updated_at: Date | string };

const readSettings = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.MutableJson)));

export function readConfigSettings(sql: SqlClient.SqlClient, owner: string) {
  if (!isSqlite(sql))
    return sql<SettingsRow>`SELECT settings,version,updated_at FROM user_settings WHERE user_id=${owner}`;

  return sql<{
    settings: string;
    version: string;
    updated_at: string;
  }>`SELECT settings, CAST(version AS TEXT) AS version,updated_at FROM user_settings WHERE user_id=${owner}`.pipe(
    Effect.map((rows) => rows.map((row) => ({ ...row, settings: readSettings(row.settings) }))),
  );
}

export function applySettings(sql: SqlClient.SqlClient, owner: string, row: ConfigRow, self: string, host: SharedHost) {
  return Effect.gen(function* () {
    const current = (yield* readConfigSettings(sql, owner))[0];

    const deleted =
      row.deleted.value === true && Object.values(row.fields).every((f) => compareClock(f.hlc, row.deleted.hlc) <= 0);

    const ids = yield* instanceIds(sql, owner);

    const values = deleted
      ? Object.fromEntries(Object.keys(settingsValues(current?.settings ?? {}, self)).map((key) => [key, null]))
      : mapSettingsInstances(
          Object.fromEntries(Object.entries(row.fields).map(([key, field]) => [key, field.value])),
          ids.toLocal,
        );

    const parsed = yield* Effect.try(() => {
      const stored = current?.settings ?? {};
      const patch = receiveAgentDefaults(values, stored);

      return settingsRequest(materializeSettings(stored, patch, self), BigInt(current?.version ?? 0));
    }).pipe(Effect.result);

    if (Result.isFailure(parsed)) {
      row.unsupported = "Not supported on this computer";

      return { cli: false, moduleChanges: [] };
    }

    const request = parsed.success;

    const valid = yield* Effect.tryPromise(() => host.validateSettings?.(request) ?? Promise.resolve()).pipe(
      Effect.result,
    );

    if (Result.isFailure(valid)) {
      row.unsupported = "Not supported on this computer";

      return { cli: false, moduleChanges: [] };
    }

    const settings = yield* SettingsStore;

    const { moduleChanges } = yield* settings.updateUser({
      userId: owner,
      synced: true,
      expectedVersion: request.expectedVersion,
      ...(request.appearance && { appearance: request.appearance }),
      ...(request.threadDefaults && { threadDefaults: request.threadDefaults }),
      ...(request.general && { general: request.general }),
      ...(request.composer && { composer: request.composer }),
      ...(request.sidebar && { sidebar: request.sidebar }),
      ...(request.textGeneration && { textGeneration: request.textGeneration }),
      ...(request.cliUpdates && { cliUpdates: request.cliUpdates }),
      ...(request.modules && { modules: request.modules }),
      ...(request.threadRetention && { threadRetention: request.threadRetention }),
      ...(request.threadAutoArchive && { threadAutoArchive: request.threadAutoArchive }),
      ...(request.providerLimits && { providerLimits: request.providerLimits }),
      ...(request.agentToolDefaults && { agentToolDefaults: request.agentToolDefaults }),
      timezone: request.timezone ?? "",
    });

    return {
      moduleChanges,
      cli:
        JSON.stringify(current?.settings["cliUpdates"] ?? {}) !==
        JSON.stringify(request.cliUpdates ? { intervalMinutes: request.cliUpdates.intervalMinutes } : {}),
    };
  });
}
