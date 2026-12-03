import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { permissionGuidance, supportsThreadPermission } from "@canopy/domain/harnesses";
import { cancelStaleGenerations } from "./generation-cancellation.ts";
import { create } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { storedSidebarWidth } from "@canopy/domain";
import { SettingsStore } from "../store/index.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { coreBackgroundFailure, coreLog, coreRun } from "./core-broadcast.ts";
import { unpinBot, type AppearancePreferencePatch } from "../store/settings.ts";
import { StoreHooks } from "../store/hooks.ts";
import { validateSandboxProfiles, validateUserSettings } from "./settings-validation.ts";
import type { ModuleChange } from "../store/module-transitions.ts";
import { botModuleChanged } from "./bot-module-runtime.ts";
import { reconcileThreadModule } from "./thread-module-runtime.ts";
import { coreConfigsChanged } from "./core-providers.ts";
import { SqlClient } from "effect/sql";
import { isEntityId, nodeRef, splitId } from "@canopy/domain/computers";
import { checkAdvisor } from "./thread-advisor.ts";
import { uuid } from "../agent-environment/composition.ts";

/** Defaults must point at the user's own workspace (in the project, for project settings). */
export async function coreCheckThreadDefaults(
  hostContext: GatewayCore,
  defaults: ui.ThreadDefaults,
  projectId?: string,
): Promise<void> {
  if (![defaults.permissionMode, defaults.subagentPermissionMode].every((mode) => mode in PermissionMode))
    throw new InvalidError("Unknown permissions. Choose a supported mode.");

  if (!defaults.useLastAgent && !supportsThreadPermission(defaults.provider, defaults.permissionMode))
    throw new InvalidError(permissionGuidance(defaults.provider));

  if (projectId && defaults.subagentPermissionMode !== PermissionMode.UNSPECIFIED)
    throw new InvalidError("Set subagent permissions in Settings → Threads.");

  if (defaults.providerProfileId.length > 100 || defaults.models.some((m) => m.model.length > 200))
    throw new InvalidError("model or profile id is too long");

  if (new Set(defaults.models.map((m) => m.provider)).size !== defaults.models.length)
    throw new InvalidError("one model per provider");

  if (defaults.advisorProjects && projectId) throw new InvalidError("Set advisor project scope in Settings → Threads.");

  if (defaults.advisorProjects?.projectIds.some((id) => !isEntityId(id)))
    throw new InvalidError("Choose valid projects for the advisor.");

  checkAdvisor(defaults.advisor);

  if (!defaults.workspaceId) return;
  const projects = await coreRun(hostContext, (s) => s.listProjects(hostContext[coreState].options.userId));
  const workspace = projects.flatMap((p) => p.workspaces).find((w) => w.id === defaults.workspaceId);

  if (!workspace || (projectId && workspace.projectId !== projectId)) throw new InvalidError("workspace not found");
}

function localAdvisorScope(core: GatewayCore, defaults: ui.ThreadDefaults) {
  const scope = defaults.advisorProjects;

  if (!scope) return defaults;

  const home = core.computers && nodeRef(core.computers.hello().nodeId);

  const ids = scope.projectIds.map((value) => {
    const ref = value.toLowerCase();
    const { id, node } = splitId(ref);

    return node === home ? id : ref;
  });

  return { ...defaults, advisorProjects: { ...scope, projectIds: [...new Set(ids)].sort() } };
}

export function coreSettings<A, E>(
  hostContext: GatewayCore,
  use: (store: SettingsStore["Service"]) => Effect.Effect<A, E>,
): Promise<A> {
  return hostContext[coreState].actions.run(SettingsStore.use(use));
}

/** The viewing gateway may have a pin that has not reached the bot's home yet. */
export async function coreUnpinRemoteBot(core: GatewayCore, botId: string) {
  const { userId } = core[coreState].options;

  const settings = await core[coreState].actions
    .run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const hooks = yield* StoreHooks;

        return yield* sql.withTransaction(
          Effect.andThen(hooks.config.lock(sql, userId), unpinBot(sql, hooks.config, userId, botId)),
        );
      }),
    )
    .catch(() => {
      coreLog(core, "bots: could not remove a local pin after remote deletion");
    });

  if (settings)
    core.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "userSettings", value: settings } }));
}

type UserSettingsOptions = {
  readonly receipt?: (sql: SqlClient.SqlClient) => Effect.Effect<void>;
  /** Internal single-field update. No public RPC accepts a partial appearance section. */
  readonly appearancePreference?: AppearancePreferencePatch;
};

export interface CoreSettingsMethods {
  settings(): Promise<ui.GetSettingsResponse>;
  updateUserSettings(request: ui.UpdateUserSettingsRequest, options?: UserSettingsOptions): Promise<ui.UserSettings>;
  updateProjectSettings(request: ui.UpdateProjectSettingsRequest, signal?: AbortSignal): Promise<ui.ProjectSettings>;
}

/** Refresh only local workers that inherit the account's CLI update interval. */
export async function coreCliDefaultsChanged(host: GatewayCore) {
  const userId = host[coreState].options.userId;

  const changed = await host[coreState].actions.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql<{ worker_id: string }>`UPDATE worker_configs AS c SET version = c.version + 1,
        updated_by = ${userId}, updated_at = ${databaseNow(sql)} FROM workers w
        WHERE w.id = c.worker_id AND w.owner_user_id = ${userId}
          AND ${isSqlite(sql) ? sql`json_type(c.config,'$.cliUpdateCheckMinutes') IS NULL` : sql`NOT (c.config ? 'cliUpdateCheckMinutes')`} RETURNING worker_id`;
    }),
  );

  await coreConfigsChanged(
    host,
    changed.map((row) => row.worker_id),
  );

  const check = () => {
    void host.cli.checks.tick().catch(coreBackgroundFailure(host, "Could not refresh CLI tool status"));
  };

  if (!host[coreState].actions.defer(check)) check();
}

export async function coreModulesChanged(
  core: GatewayCore,
  settings: ui.UserSettings,
  changes: readonly ModuleChange[],
) {
  if (!changes.length) return;

  if (core[coreState].actions.defer(() => coreModulesChanged(core, settings, changes))) return;
  core[coreState].moduleStreams.update(settings);
  core.computers?.setMirrorModules(settings);

  for (const { module, enabled } of changes) {
    if (module === "threads") {
      if (!enabled) await cancelStaleGenerations(core, core.link.connections.values());
      // Both jobs re-read current settings; a later commit may already have superseded this notice.
      await core.copyJobs.tick();

      if (enabled) void core.worktreeCleanup.tick();
      await reconcileThreadModule(core, enabled);

      if (enabled) await core.imports.runner.tick();
    } else {
      core.messengers.wake();
      await botModuleChanged(core, enabled);
    }
  }
}

export const coreSettingsMethods: CoreSettingsMethods = {
  // ------------------------------------------------------------------ settings (UI)

  async settings(this: GatewayCore): Promise<ui.GetSettingsResponse> {
    const [user, projects] = await Promise.all([
      coreSettings(this, (s) => s.user(this[coreState].options.userId)),
      coreSettings(this, (s) => s.projects(this[coreState].options.userId)),
    ]);

    const limits = await this.attachmentLimits;

    return create(ui.GetSettingsResponseSchema, {
      user,
      projects,
      attachmentLimits: {
        maxFileBytes: BigInt(limits.maxFileBytes),
        maxMessageBytes: BigInt(limits.maxMessageBytes),
        maxFiles: limits.maxFiles,
      },
    });
  },

  /** The sidebar width is held within its limits instead of refused (a drag past them is not an error). */
  async updateUserSettings(
    this: GatewayCore,
    request: ui.UpdateUserSettingsRequest,
    options?: UserSettingsOptions,
  ): Promise<ui.UserSettings> {
    validateUserSettings(request);
    const sandboxProfiles = request.sandboxProfiles && validateSandboxProfiles(request.sandboxProfiles);

    if (request.threadDefaults) await coreCheckThreadDefaults(this, request.threadDefaults);

    const { settings, moduleChanges } = await coreSettings(this, (s) =>
      s.updateUser({
        userId: this[coreState].options.userId,
        ...(request.attachmentLimits && { attachmentLimits: request.attachmentLimits }),
        ...(request.workerGatewayUrl !== undefined && { workerGatewayUrl: request.workerGatewayUrl }),
        ...(request.appearance && {
          appearance: { ...request.appearance, sidebarWidth: storedSidebarWidth(request.appearance.sidebarWidth) },
        }),
        ...(options?.appearancePreference && { appearancePreference: options.appearancePreference }),
        ...(request.timezone !== undefined && { timezone: request.timezone }),
        ...(request.threadDefaults && { threadDefaults: localAdvisorScope(this, request.threadDefaults) }),
        ...(request.agentRolesEnabled !== undefined && { agentRolesEnabled: request.agentRolesEnabled }),
        ...(request.modelFavorites && { modelFavorites: request.modelFavorites }),
        ...(request.composer && { composer: request.composer }),
        ...(request.general && { general: request.general }),
        ...(request.cliUpdates && { cliUpdates: request.cliUpdates }),
        ...(request.appUpdates && { appUpdates: request.appUpdates }),
        ...(request.modules && { modules: request.modules }),
        ...(request.threadRetention && { threadRetention: request.threadRetention }),
        ...(request.threadAutoArchive && { threadAutoArchive: request.threadAutoArchive }),
        ...(request.agentToolDefaults && { agentToolDefaults: request.agentToolDefaults }),
        ...(sandboxProfiles && { sandboxProfiles }),
        ...(request.textGeneration && { textGeneration: request.textGeneration }),
        ...(request.sidebar && {
          sidebar: {
            ...request.sidebar,
            projectIds: [...new Set(request.sidebar.projectIds)],
            pinnedThreadIds: [...new Set(request.sidebar.pinnedThreadIds)],
            pinnedBotIds: [...new Set(request.sidebar.pinnedBotIds)],
          },
        }),
        expectedVersion: request.expectedVersion,
        ...(options?.receipt && { receipt: options.receipt }),
      }),
    );

    this.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "userSettings", value: settings } }));

    await coreModulesChanged(this, settings, moduleChanges);

    if (request.cliUpdates) await coreCliDefaultsChanged(this);

    return settings;
  },

  async updateProjectSettings(
    this: GatewayCore,
    request: ui.UpdateProjectSettingsRequest,
    signal?: AbortSignal,
  ): Promise<ui.ProjectSettings> {
    if (
      request.clearAgentRolesEnabled &&
      (request.agentRolesEnabled !== undefined || request.threadDefaults?.agentRolesEnabled !== undefined)
    )
      throw new InvalidError("Choose a project agent roles override or inherit the account setting.");

    if (request.threadDefaults) await coreCheckThreadDefaults(this, request.threadDefaults, request.projectId);
    const enabled = request.clearAgentRolesEnabled ? null : request.agentRolesEnabled;
    const suggestions = request.threadSuggestions;

    if (
      suggestions &&
      (!uuid(request.projectId) ||
        ((suggestions.linearAccountId || suggestions.linearProjectId) &&
          !(uuid(suggestions.linearAccountId) && uuid(suggestions.linearProjectId))))
    )
      throw new InvalidError("Choose a Linear account and enter a Linear project ID.");

    const suggestionAccountRevision = suggestions?.linearAccountId
      ? await this.connectors.threadSuggestions.verify(request.projectId, suggestions, request.expectedVersion, signal)
      : undefined;

    if (suggestions && signal?.aborted)
      throw new ConnectError("Saving thread suggestions was cancelled.", Code.Canceled);

    const settings = await coreSettings(this, (s) =>
      s.updateProject({
        userId: this[coreState].options.userId,
        projectId: request.projectId,
        ...(request.threadDefaults && { threadDefaults: request.threadDefaults }),
        ...(enabled !== undefined && { agentRolesEnabled: enabled }),
        ...(suggestions && { threadSuggestions: suggestions }),
        ...(suggestionAccountRevision && { suggestionAccountRevision }),
        expectedVersion: request.expectedVersion,
      }),
    );

    this.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "projectSettings", value: settings } }));

    return settings;
  },
};
