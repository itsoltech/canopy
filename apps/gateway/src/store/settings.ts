import {
  toUser,
  accountToolDefaults,
  storeGeneral,
  toProject,
  threadDefaults,
  type SettingsRow as Row,
  type ProjectRow,
  type Stored,
} from "./settings-row.ts";
import { jsonRows, wallTime } from "../sql-values.ts";
import { rowLock, isSqlite, databaseNow } from "./storage-sql.ts";
import { create, toJson, type JsonValue } from "@bufbuild/protobuf";
import { AgentToolSessionDefaultsSchema, type AgentToolSessionDefaults, ui } from "@canopy/contracts";
import { isJsonObject } from "@canopy/domain";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { SettingsConflict, writeSettingsRow } from "./settings-version.ts";
import { NotFound } from "./store.ts";
import { lockModuleChanges } from "./module-access.ts";
import { reconcileModuleChanges, storeModules, type ModuleChange } from "./module-transitions.ts";
import { queryMethods } from "../diagnostics/query-context.ts";
import { Invalid } from "./errors.ts";
import { StoreHooks, type ConfigJournal, type StoreHookSet } from "./hooks.ts";

/**
 * User and project settings (docs/ui-api.md): stored by the gateway, the browser only reads and writes
 * them. Stored sections are read leniently (fields dropped from the contract are ignored).
 * UI writes replace supplied sections as a whole. Every write bumps the version and names the version it
 * started from, so two devices never overwrite each other unnoticed.
 */

export { SettingsConflict } from "./settings-version.ts";

type Fx<A> = Effect.Effect<A, SqlError.SqlError | NotFound | SettingsConflict>;

export type SettingsReceipt = (sql: SqlClient.SqlClient) => Effect.Effect<void>;

/** Internal bot write. Merge the single protobuf field without normalizing neighboring stored fields. */
export type AppearancePreferencePatch =
  | { colorScheme: ui.ColorScheme; chatWidth?: never }
  | { chatWidth: ui.ChatWidth; colorScheme?: never };

function patchAppearance(stored: JsonValue | undefined, patch: AppearancePreferencePatch) {
  const update = toJson(ui.AppearanceSettingsSchema, create(ui.AppearanceSettingsSchema, patch));

  return { ...(isJsonObject(stored) && stored), ...(isJsonObject(update) && update) };
}

/** Older section writers omit the opt-in. A direct patch also preserves newer neighboring JSON fields. */
function threadDefaultsChange(
  stored: Stored,
  replacement: ui.ThreadDefaults | undefined,
  agentRolesEnabled: boolean | null | undefined,
  synced = false,
) {
  if (!replacement && agentRolesEnabled === undefined) return {};
  const base = replacement ? toJson(ui.ThreadDefaultsSchema, replacement) : stored.threadDefaults;
  const next = { ...(isJsonObject(base) && base) };

  const enabled =
    agentRolesEnabled !== undefined
      ? agentRolesEnabled
      : (replacement?.agentRolesEnabled ?? (synced ? undefined : threadDefaults(stored).agentRolesEnabled));

  delete next["agentRolesEnabled"];
  delete next["agent_roles_enabled"];

  if (enabled !== undefined && enabled !== null) next["agentRolesEnabled"] = enabled;

  return { threadDefaults: next };
}

export function unpinRemoteBot(userId: string, botId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const hooks = yield* StoreHooks;

    return yield* sql.withTransaction(
      Effect.andThen(hooks.config.lock(sql, userId), unpinBot(sql, hooks.config, userId, botId)),
    );
  });
}

/** The caller holds the config clock before acquiring lifecycle or settings rows. */
export function unpinBot(sql: SqlClient.SqlClient, config: ConfigJournal, owner: string, botId: string) {
  return Effect.gen(function* () {
    const [before] = yield* sql<Row>`SELECT settings, CAST(version AS TEXT) AS version, updated_at FROM user_settings
      WHERE user_id = ${owner} AND ${isSqlite(sql) ? sql`EXISTS(SELECT 1 FROM json_each(settings,'$.sidebar.pinnedBotIds') WHERE value=${botId})` : sql`settings #> '{sidebar,pinnedBotIds}' ? ${botId}`} ${rowLock(sql)}`.pipe(
      Effect.map(jsonRows(sql, "settings")),
    );

    if (!before) return undefined;

    const [after] = yield* sql<Row>`UPDATE user_settings SET settings = ${
      isSqlite(sql)
        ? sql`json_set(settings,'$.sidebar.pinnedBotIds',
      json(COALESCE((SELECT json_group_array(value ORDER BY key) FROM json_each(settings,'$.sidebar.pinnedBotIds') WHERE value<>${botId}), '[]')))`
        : sql`jsonb_set(settings, '{sidebar,pinnedBotIds}',
      coalesce((SELECT jsonb_agg(pin.value ORDER BY pin.position)
        FROM jsonb_array_elements_text(settings #> '{sidebar,pinnedBotIds}') WITH ORDINALITY AS pin(value, position)
        WHERE pin.value <> ${botId}), '[]'::jsonb))`
    },
      version = version + 1, updated_at = ${databaseNow(sql)} WHERE user_id = ${owner}
      RETURNING settings, CAST(version AS TEXT) AS version, updated_at`.pipe(Effect.map(jsonRows(sql, "settings")));

    yield* config.settingsChanged(sql, owner, { ...before.settings }, { ...after!.settings });

    return toUser(after);
  });
}

function readSettings(
  sql: SqlClient.SqlClient,
): Pick<SettingsStore["Service"], "user" | "projects" | "projectThreadDefaults"> {
  return {
    user: (userId) =>
      sql<Row>`SELECT settings, CAST(version AS TEXT) AS version, updated_at FROM user_settings WHERE user_id = ${userId}`.pipe(
        Effect.map(jsonRows(sql, "settings")),
        Effect.map((rows) => toUser(rows[0])),
      ),

    projects: (ownerUserId) =>
      sql<ProjectRow>`
        SELECT s.project_id, s.settings, CAST(s.version AS TEXT) AS version, s.updated_at FROM project_settings s JOIN projects p ON p.id = s.project_id
         WHERE p.owner_user_id = ${ownerUserId} AND p.archived_at IS NULL ORDER BY p.created_at`.pipe(
        Effect.map(jsonRows(sql, "settings")),
        Effect.map((rows) => rows.map((r) => toProject(r.project_id, r))),
      ),

    projectThreadDefaults: (ownerUserId, projectId) =>
      sql<{ kind: string; user: Stored | null; project: Stored | null }>`
        SELECT p.kind, u.settings AS "user", s.settings AS project FROM projects p
          LEFT JOIN user_settings u ON u.user_id = p.owner_user_id
          LEFT JOIN project_settings s ON s.project_id = p.id
        WHERE p.id = ${projectId} AND p.owner_user_id = ${ownerUserId}
          AND p.archived_at IS NULL`.pipe(
        Effect.map(jsonRows(sql, "user", "project")),
        Effect.map(
          ([row]) =>
            row && {
              user: threadDefaults(row.user ?? {}),
              project: row.kind === "scratch" ? undefined : threadDefaults(row.project ?? {}),
            },
        ),
      ),
  };
}

function updateProject(
  sql: SqlClient.SqlClient,
  hooks: StoreHookSet,
  {
    userId,
    projectId,
    threadDefaults: nextDefaults,
    agentRolesEnabled,
    threadSuggestions,
    suggestionAccountRevision,
    expectedVersion,
  }: Parameters<SettingsStore["Service"]["updateProject"]>[0],
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* hooks.config.lock(sql, userId);

      const owned =
        yield* sql`SELECT 1 FROM projects WHERE id = ${projectId} AND owner_user_id = ${userId} AND archived_at IS NULL AND kind <> 'scratch'`;

      if (owned.length === 0) return yield* Effect.fail(new NotFound("project not found"));

      const current =
        (yield* sql<Row>`SELECT settings, CAST(version AS TEXT) AS version, updated_at FROM project_settings WHERE project_id = ${projectId} ${rowLock(sql)}`.pipe(
          Effect.map(jsonRows(sql, "settings")),
        ))[0];

      const stored = current?.settings ?? {};

      const next: Stored = {
        ...stored,
        ...threadDefaultsChange(stored, nextDefaults, agentRolesEnabled),
        ...(threadSuggestions && {
          threadSuggestions: toJson(ui.ThreadSuggestionSettingsSchema, threadSuggestions),
        }),
      };

      const row = yield* writeSettingsRow({
        current,
        expected: expectedVersion,
        next,
        insert: (settings) =>
          sql<Row>`
          INSERT INTO project_settings (project_id, settings, version, updated_by) VALUES (${projectId}, ${settings}, 1, ${userId})
          RETURNING settings, CAST(version AS TEXT) AS version, updated_at`.pipe(Effect.map(jsonRows(sql, "settings"))),
        update: (settings, version) =>
          sql<Row>`
          UPDATE project_settings SET settings = ${settings}, version = version + 1, updated_by = ${userId}, updated_at = ${databaseNow(sql)}
           WHERE project_id = ${projectId} AND version = ${version} RETURNING settings, CAST(version AS TEXT) AS version, updated_at`.pipe(
            Effect.map(jsonRows(sql, "settings")),
          ),
      });

      yield* hooks.checkSuggestionChange(
        sql,
        userId,
        projectId,
        stored.threadSuggestions,
        threadSuggestions,
        suggestionAccountRevision,
      );
      yield* hooks.config.recordProjects(sql);

      return toProject(projectId, row);
    }),
  );
}

export class SettingsStore extends Context.Service<
  SettingsStore,
  {
    user(userId: string): Fx<ui.UserSettings>;
    projects(ownerUserId: string): Fx<ui.ProjectSettings[]>;
    projectThreadDefaults(
      ownerUserId: string,
      projectId: string,
    ): Fx<
      | {
          user: ui.ThreadDefaults;
          project: ui.ThreadDefaults | undefined;
        }
      | undefined
    >;
    updateUser(input: {
      /** The sync engine already versions this write in the surrounding transaction. */
      synced?: boolean;
      userId: string;
      appearance?: ui.AppearanceSettings;
      appearancePreference?: AppearancePreferencePatch;
      threadDefaults?: ui.ThreadDefaults;
      agentRolesEnabled?: boolean;
      modelFavorites?: ui.ModelFavorites;
      composer?: ui.ComposerSettings;
      textGeneration?: ui.TextGenerationSettings;
      sidebar?: ui.SidebarSettings;
      general?: ui.GeneralSettings;
      cliUpdates?: ui.CliUpdateSettings;
      appUpdates?: ui.AppUpdateSettings;
      modules?: ui.ModuleSettings;
      threadRetention?: ui.ThreadRetentionSettings;
      threadAutoArchive?: ui.ThreadAutoArchiveSettings;
      providerLimits?: ui.ProviderLimitsSettings;
      agentToolDefaults?: AgentToolSessionDefaults;
      sandboxProfiles?: ui.SandboxProfiles;
      timezone?: string;
      workerGatewayUrl?: string;
      attachmentLimits?: ui.AttachmentLimits;
      expectedVersion: bigint;
      /** Runs last in the same transaction (an import records what it changed, docs/import.md "Blokady"). */
      receipt?: SettingsReceipt;
    }): Fx<{ settings: ui.UserSettings; moduleChanges: ModuleChange[] }>;
    updateProject(input: {
      userId: string;
      projectId: string;
      threadDefaults?: ui.ThreadDefaults;
      agentRolesEnabled?: boolean | null;
      threadSuggestions?: ui.ThreadSuggestionSettings;
      suggestionAccountRevision?: string;
      expectedVersion: bigint;
    }): Effect.Effect<ui.ProjectSettings, SqlError.SqlError | NotFound | SettingsConflict | Invalid>;
  }
>()("canopy/gateway/SettingsStore") {
  static readonly layer = Layer.effect(
    SettingsStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const hooks = yield* StoreHooks;

      const store: SettingsStore["Service"] = {
        ...readSettings(sql),

        updateUser: ({
          synced,
          userId,
          appearance: nextAppearance,
          appearancePreference,
          threadDefaults: nextDefaults,
          agentRolesEnabled,
          modelFavorites: nextFavorites,
          composer: nextComposer,
          textGeneration: nextGeneration,
          sidebar: nextSidebar,
          general,
          cliUpdates,
          appUpdates,
          modules,
          threadRetention,
          threadAutoArchive,
          providerLimits,
          agentToolDefaults,
          sandboxProfiles,
          timezone,
          workerGatewayUrl,
          attachmentLimits,
          expectedVersion,
          receipt,
        }) =>
          sql.withTransaction(
            Effect.gen(function* () {
              // Messenger file admission also depends on the owner’s current attachment limits.
              if (modules || attachmentLimits) yield* lockModuleChanges(sql, userId);
              yield* hooks.config.lock(sql, userId);

              const current =
                (yield* sql<Row>`SELECT settings, CAST(version AS TEXT) AS version, updated_at FROM user_settings WHERE user_id = ${userId} ${rowLock(sql)}`.pipe(
                  Effect.map(jsonRows(sql, "settings")),
                ))[0];

              const stored = current?.settings ?? {};

              const next: Stored = {
                ...stored,
                ...(attachmentLimits && { attachmentLimits: toJson(ui.AttachmentLimitsSchema, attachmentLimits) }),
                ...(workerGatewayUrl !== undefined && { workerGatewayUrl }),
                ...(timezone !== undefined && { timezone }),
                ...(nextAppearance && { appearance: toJson(ui.AppearanceSettingsSchema, nextAppearance) }),
                ...(appearancePreference && {
                  appearance: patchAppearance(stored.appearance, appearancePreference),
                }),
                ...threadDefaultsChange(stored, nextDefaults, agentRolesEnabled, synced),
                ...(nextFavorites && { modelFavorites: toJson(ui.ModelFavoritesSchema, nextFavorites) }),
                ...(nextComposer && { composer: toJson(ui.ComposerSettingsSchema, nextComposer) }),
                ...(nextGeneration && { textGeneration: toJson(ui.TextGenerationSettingsSchema, nextGeneration) }),
                ...(nextSidebar && { sidebar: toJson(ui.SidebarSettingsSchema, nextSidebar) }),
                ...(general && { general: storeGeneral(stored, general, synced) }),
                ...(cliUpdates && { cliUpdates: toJson(ui.CliUpdateSettingsSchema, cliUpdates) }),
                ...(appUpdates && { appUpdates: toJson(ui.AppUpdateSettingsSchema, appUpdates) }),
                ...(modules && storeModules(modules)),
                ...(threadRetention && { threadRetention: toJson(ui.ThreadRetentionSettingsSchema, threadRetention) }),
                ...(threadAutoArchive && {
                  threadAutoArchive: toJson(ui.ThreadAutoArchiveSettingsSchema, threadAutoArchive),
                }),
                ...(providerLimits && {
                  providerLimits: toJson(ui.ProviderLimitsSettingsSchema, providerLimits),
                }),
                ...(agentToolDefaults && {
                  agentToolDefaults: toJson(AgentToolSessionDefaultsSchema, accountToolDefaults(agentToolDefaults)),
                }),
                ...(sandboxProfiles && { sandboxProfiles: toJson(ui.SandboxProfilesSchema, sandboxProfiles) }),
              };

              const row = yield* writeSettingsRow({
                current,
                expected: expectedVersion,
                next,
                insert: (settings) =>
                  sql<Row>`
                  INSERT INTO user_settings (user_id, settings, version, inactivity_archive_changed_at)
                  VALUES (${userId}, ${settings}, 1,
                    CASE WHEN ${threadAutoArchive !== undefined} THEN ${wallTime(sql)} END)
                  RETURNING settings, CAST(version AS TEXT) AS version, updated_at`.pipe(
                    Effect.map(jsonRows(sql, "settings")),
                  ),
                update: (settings, version) =>
                  sql<Row>`
                  UPDATE user_settings SET settings = ${settings}, version = version + 1, updated_at = ${databaseNow(sql)},
                    inactivity_archive_changed_at = CASE
                      WHEN ${
                        isSqlite(sql)
                          ? sql`settings->'$.threadAutoArchive.inactiveThreadDays' IS DISTINCT FROM ${settings}->'$.threadAutoArchive.inactiveThreadDays'`
                          : sql`settings #> '{threadAutoArchive,inactiveThreadDays}' IS DISTINCT FROM ${settings}::jsonb #> '{threadAutoArchive,inactiveThreadDays}'`
                      } THEN ${wallTime(sql)}
                      ELSE inactivity_archive_changed_at END
                   WHERE user_id = ${userId} AND version = ${version} RETURNING settings, CAST(version AS TEXT) AS version, updated_at`.pipe(
                    Effect.map(jsonRows(sql, "settings")),
                  ),
              });

              const moduleChanges = modules
                ? yield* reconcileModuleChanges(sql, hooks.modules, userId, stored, modules)
                : [];

              if (!synced) yield* hooks.config.settingsChanged(sql, userId, { ...stored }, { ...next });

              if (receipt) yield* receipt(sql);

              return { settings: toUser(row), moduleChanges };
            }),
          ),

        updateProject: (input) => updateProject(sql, hooks, input),
      };

      return SettingsStore.of(queryMethods("settings.store", store));
    }),
  );
}
