import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentToolSessionDefaultsSchema, type AgentToolSessionDefaults, ui } from "@canopy/contracts";
import { isJsonObject } from "@canopy/domain";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { isUniqueViolation } from "./agent-bus.ts";
import { NotFound } from "./store.ts";
import { lockModuleChanges } from "./module-access.ts";
import {
  moduleSettings,
  reconcileModuleChanges,
  storeModules,
  type ModuleChange,
  type StoredModuleState,
} from "./module-transitions.ts";
import { configLock, configSettingsChanged } from "../config-sync/persistence.ts";
import { recordProjects } from "../config-sync/project-records.ts";
import { queryMethods } from "../diagnostics/query-context.ts";

/**
 * User and project settings (docs/ui-api.md): stored by the gateway, the browser only reads and writes
 * them. Stored sections are read leniently (fields dropped from the contract are ignored).
 * UI writes replace supplied sections as a whole. Every write bumps the version and names the version it
 * started from, so two devices never overwrite each other unnoticed.
 */

/** The write started from an older version: the client reloads and applies its change again. */
export class SettingsConflict extends Error {
  override readonly name = "SettingsConflict";
}

type Fx<A> = Effect.Effect<A, SqlError.SqlError | NotFound | SettingsConflict>;

interface Row {
  /** jsonb written only by this store. */
  settings: Stored;
  version: bigint | number;
  updated_at: Date;
}

interface ProjectRow extends Row {
  project_id: string;
}

/** Stored JSON: the protobuf JSON of each section. */
interface Stored extends StoredModuleState {
  attachmentLimits?: JsonValue;
  workerGatewayUrl?: string;
  timezone?: string;
  appearance?: JsonValue;
  threadDefaults?: JsonValue;
  modelFavorites?: JsonValue;
  composer?: JsonValue;
  textGeneration?: JsonValue;
  sidebar?: JsonValue;
  general?: JsonValue;
  cliUpdates?: JsonValue;
  appUpdates?: JsonValue;
  threadRetention?: JsonValue;
  threadAutoArchive?: JsonValue;
  agentToolDefaults?: JsonValue;
  sandboxProfiles?: JsonValue;
}

/** Internal bot write. Merge the single protobuf field without normalizing neighboring stored fields. */
export type AppearancePreferencePatch =
  | { colorScheme: ui.ColorScheme; chatWidth?: never }
  | { chatWidth: ui.ChatWidth; colorScheme?: never };

function patchAppearance(stored: JsonValue | undefined, patch: AppearancePreferencePatch) {
  const update = toJson(ui.AppearanceSettingsSchema, create(ui.AppearanceSettingsSchema, patch));

  return { ...(isJsonObject(stored) && stored), ...(isJsonObject(update) && update) };
}

const appearance = (stored: Stored) =>
  stored.appearance
    ? fromJson(ui.AppearanceSettingsSchema, stored.appearance, { ignoreUnknownFields: true })
    : create(ui.AppearanceSettingsSchema, {});

const threadDefaults = (stored: Stored) =>
  stored.threadDefaults
    ? fromJson(ui.ThreadDefaultsSchema, stored.threadDefaults, { ignoreUnknownFields: true })
    : create(ui.ThreadDefaultsSchema, {});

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

const modelFavorites = (stored: Stored) =>
  stored.modelFavorites
    ? fromJson(ui.ModelFavoritesSchema, stored.modelFavorites, { ignoreUnknownFields: true })
    : create(ui.ModelFavoritesSchema, {});

const composer = (stored: Stored) =>
  stored.composer
    ? fromJson(ui.ComposerSettingsSchema, stored.composer, { ignoreUnknownFields: true })
    : create(ui.ComposerSettingsSchema, {});

const toUser = (row: Row | undefined) => {
  const stored = row?.settings ?? {};

  return create(ui.UserSettingsSchema, {
    ...(stored.attachmentLimits && { attachmentLimits: fromJson(ui.AttachmentLimitsSchema, stored.attachmentLimits) }),
    workerGatewayUrl: stored.workerGatewayUrl ?? "",
    timezone: stored.timezone ?? "",
    appearance: appearance(stored),
    threadDefaults: threadDefaults(stored),
    agentToolDefaults: fromJson(AgentToolSessionDefaultsSchema, stored.agentToolDefaults ?? {}, {
      ignoreUnknownFields: true,
    }),
    ...(stored.sandboxProfiles && {
      sandboxProfiles: fromJson(ui.SandboxProfilesSchema, stored.sandboxProfiles, { ignoreUnknownFields: true }),
    }),
    modules: moduleSettings(stored),
    threadRetention: fromJson(ui.ThreadRetentionSettingsSchema, stored.threadRetention ?? {}, {
      ignoreUnknownFields: true,
    }),
    threadAutoArchive: fromJson(ui.ThreadAutoArchiveSettingsSchema, stored.threadAutoArchive ?? {}, {
      ignoreUnknownFields: true,
    }),
    modelFavorites: modelFavorites(stored),
    composer: composer(stored),
    cliUpdates: stored.cliUpdates
      ? fromJson(ui.CliUpdateSettingsSchema, stored.cliUpdates, { ignoreUnknownFields: true })
      : create(ui.CliUpdateSettingsSchema),
    appUpdates: fromJson(ui.AppUpdateSettingsSchema, stored.appUpdates ?? {}, { ignoreUnknownFields: true }),
    general: stored.general
      ? fromJson(ui.GeneralSettingsSchema, stored.general, { ignoreUnknownFields: true })
      : create(ui.GeneralSettingsSchema),
    sidebar: stored.sidebar
      ? fromJson(ui.SidebarSettingsSchema, stored.sidebar, { ignoreUnknownFields: true })
      : create(ui.SidebarSettingsSchema),
    textGeneration: stored.textGeneration
      ? fromJson(ui.TextGenerationSettingsSchema, stored.textGeneration, { ignoreUnknownFields: true })
      : create(ui.TextGenerationSettingsSchema),
    version: BigInt(row?.version ?? 0),
    ...(row && { updatedAt: timestampFromDate(new Date(row.updated_at)) }),
  });
};

const toProject = (projectId: string, row: Row | undefined) =>
  create(ui.ProjectSettingsSchema, {
    projectId,
    threadDefaults: threadDefaults(row?.settings ?? {}),
    version: BigInt(row?.version ?? 0),
    ...(row && { updatedAt: timestampFromDate(new Date(row.updated_at)) }),
  });

/** The caller holds the config clock before acquiring lifecycle or settings rows. */
export function unpinBot(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return Effect.gen(function* () {
    const [before] = yield* sql<Row>`SELECT settings, version, updated_at FROM user_settings
      WHERE user_id = ${owner}::uuid AND settings #> '{sidebar,pinnedBotIds}' ? ${botId} FOR UPDATE`;

    if (!before) return undefined;

    const [after] = yield* sql<Row>`UPDATE user_settings SET settings = jsonb_set(settings, '{sidebar,pinnedBotIds}',
      coalesce((SELECT jsonb_agg(pin.value ORDER BY pin.position)
        FROM jsonb_array_elements_text(settings #> '{sidebar,pinnedBotIds}') WITH ORDINALITY AS pin(value, position)
        WHERE pin.value <> ${botId}), '[]'::jsonb)),
      version = version + 1, updated_at = now() WHERE user_id = ${owner}::uuid
      RETURNING settings, version, updated_at`;

    yield* configSettingsChanged(sql, owner, { ...before.settings }, { ...after!.settings });

    return toUser(after);
  });
}

/** Writes `next` if the stored version is still `expected` (0 = nothing stored yet). */
const write = <R extends Row>(input: {
  current: R | undefined;
  expected: bigint;
  next: Stored;
  insert: (settings: string) => Effect.Effect<readonly R[], SqlError.SqlError>;
  update: (settings: string, version: bigint) => Effect.Effect<readonly R[], SqlError.SqlError>;
}) =>
  Effect.gen(function* () {
    const version = BigInt(input.current?.version ?? 0);

    if (version !== input.expected)
      return yield* Effect.fail(new SettingsConflict("settings changed elsewhere; reload them"));
    const settings = JSON.stringify(input.next);
    const rows = input.current ? yield* input.update(settings, version) : yield* input.insert(settings);

    if (!rows[0]) return yield* Effect.fail(new SettingsConflict("settings changed elsewhere; reload them"));

    return rows[0];
  }).pipe(
    // Two first writes at once: the loser sees the primary key taken.
    Effect.catchTag("SqlError", (error): Effect.Effect<never, SettingsConflict | SqlError.SqlError> =>
      isUniqueViolation(error)
        ? Effect.fail(new SettingsConflict("settings changed elsewhere; reload them"))
        : Effect.fail(error),
    ),
  );

function readSettings(
  sql: SqlClient.SqlClient,
): Pick<SettingsStore["Service"], "user" | "projects" | "projectThreadDefaults"> {
  return {
    user: (userId) =>
      sql<Row>`SELECT settings, version, updated_at FROM user_settings WHERE user_id = ${userId}::uuid`.pipe(
        Effect.map((rows) => toUser(rows[0])),
      ),

    projects: (ownerUserId) =>
      sql<ProjectRow>`
        SELECT s.project_id, s.settings, s.version, s.updated_at FROM project_settings s JOIN projects p ON p.id = s.project_id
         WHERE p.owner_user_id = ${ownerUserId}::uuid AND p.archived_at IS NULL ORDER BY p.created_at`.pipe(
        Effect.map((rows) => rows.map((r) => toProject(r.project_id, r))),
      ),

    projectThreadDefaults: (ownerUserId, projectId) =>
      sql<{ user: Stored | null; project: Stored | null }>`
        SELECT u.settings AS "user", s.settings AS project FROM projects p
          LEFT JOIN user_settings u ON u.user_id = p.owner_user_id
          LEFT JOIN project_settings s ON s.project_id = p.id
        WHERE p.id = ${projectId}::uuid AND p.owner_user_id = ${ownerUserId}::uuid
          AND p.archived_at IS NULL AND p.kind <> 'scratch'`.pipe(
        Effect.map(
          ([row]) =>
            row && {
              user: threadDefaults(row.user ?? {}),
              project: threadDefaults(row.project ?? {}),
            },
        ),
      ),
  };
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
          project: ui.ThreadDefaults;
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
      agentToolDefaults?: AgentToolSessionDefaults;
      sandboxProfiles?: ui.SandboxProfiles;
      timezone?: string;
      workerGatewayUrl?: string;
      attachmentLimits?: ui.AttachmentLimits;
      expectedVersion: bigint;
      /** Runs last in the same transaction (an import records what it changed, docs/import.md "Blokady"). */
      receipt?: (sql: SqlClient.SqlClient) => Effect.Effect<void>;
    }): Fx<{ settings: ui.UserSettings; moduleChanges: ModuleChange[] }>;
    updateProject(input: {
      userId: string;
      projectId: string;
      threadDefaults?: ui.ThreadDefaults;
      agentRolesEnabled?: boolean | null;
      expectedVersion: bigint;
    }): Fx<ui.ProjectSettings>;
  }
>()("canopy/gateway/SettingsStore") {
  static readonly layer = Layer.effect(
    SettingsStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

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
              if (modules) yield* lockModuleChanges(sql, userId);
              yield* configLock(sql, userId);

              const current =
                (yield* sql<Row>`SELECT settings, version, updated_at FROM user_settings WHERE user_id = ${userId}::uuid FOR UPDATE`)[0];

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
                ...(general && { general: toJson(ui.GeneralSettingsSchema, general) }),
                ...(cliUpdates && { cliUpdates: toJson(ui.CliUpdateSettingsSchema, cliUpdates) }),
                ...(appUpdates && { appUpdates: toJson(ui.AppUpdateSettingsSchema, appUpdates) }),
                ...(modules && storeModules(modules)),
                ...(threadRetention && { threadRetention: toJson(ui.ThreadRetentionSettingsSchema, threadRetention) }),
                ...(threadAutoArchive && {
                  threadAutoArchive: toJson(ui.ThreadAutoArchiveSettingsSchema, threadAutoArchive),
                }),
                ...(agentToolDefaults && {
                  agentToolDefaults: toJson(AgentToolSessionDefaultsSchema, agentToolDefaults),
                }),
                ...(sandboxProfiles && { sandboxProfiles: toJson(ui.SandboxProfilesSchema, sandboxProfiles) }),
              };

              const row = yield* write({
                current,
                expected: expectedVersion,
                next,
                insert: (settings) => sql<Row>`
                  INSERT INTO user_settings (user_id, settings, version, inactivity_archive_changed_at)
                  VALUES (${userId}::uuid, ${settings}::jsonb, 1,
                    CASE WHEN ${threadAutoArchive !== undefined} THEN clock_timestamp() END)
                  RETURNING settings, version, updated_at`,
                update: (settings, version) => sql<Row>`
                  UPDATE user_settings SET settings = ${settings}::jsonb, version = version + 1, updated_at = now(),
                    inactivity_archive_changed_at = CASE
                      WHEN settings #> '{threadAutoArchive,inactiveThreadDays}' IS DISTINCT FROM
                        ${settings}::jsonb #> '{threadAutoArchive,inactiveThreadDays}' THEN clock_timestamp()
                      ELSE inactivity_archive_changed_at END
                   WHERE user_id = ${userId}::uuid AND version = ${version} RETURNING settings, version, updated_at`,
              });

              const moduleChanges = modules ? yield* reconcileModuleChanges(sql, userId, stored, modules) : [];

              if (!synced) yield* configSettingsChanged(sql, userId, { ...stored }, { ...next });

              if (receipt) yield* receipt(sql);

              return { settings: toUser(row), moduleChanges };
            }),
          ),

        updateProject: ({ userId, projectId, threadDefaults: nextDefaults, agentRolesEnabled, expectedVersion }) =>
          sql.withTransaction(
            Effect.gen(function* () {
              yield* configLock(sql, userId);

              const owned =
                yield* sql`SELECT 1 FROM projects WHERE id = ${projectId}::uuid AND owner_user_id = ${userId}::uuid AND archived_at IS NULL AND kind <> 'scratch'`;

              if (owned.length === 0) return yield* Effect.fail(new NotFound("project not found"));

              const current =
                (yield* sql<Row>`SELECT settings, version, updated_at FROM project_settings WHERE project_id = ${projectId}::uuid FOR UPDATE`)[0];

              const stored = current?.settings ?? {};

              const next: Stored = {
                ...stored,
                ...threadDefaultsChange(stored, nextDefaults, agentRolesEnabled),
              };

              const row = yield* write({
                current,
                expected: expectedVersion,
                next,
                insert: (settings) => sql<Row>`
                  INSERT INTO project_settings (project_id, settings, version, updated_by) VALUES (${projectId}::uuid, ${settings}::jsonb, 1, ${userId}::uuid)
                  RETURNING settings, version, updated_at`,
                update: (settings, version) => sql<Row>`
                  UPDATE project_settings SET settings = ${settings}::jsonb, version = version + 1, updated_by = ${userId}::uuid, updated_at = now()
                   WHERE project_id = ${projectId}::uuid AND version = ${version} RETURNING settings, version, updated_at`,
              });

              yield* recordProjects(sql);

              return toProject(projectId, row);
            }),
          ),
      };

      return SettingsStore.of(queryMethods("settings.store", store));
    }),
  );
}
