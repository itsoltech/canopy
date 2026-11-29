import { create, equals, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import { getContext, setContext } from "svelte";
import {
  AgentToolSessionDefaultsSchema,
  DesktopSessionDefaultsSchema,
  SandboxProfileSchema,
  type AgentToolSessionDefaults,
  type SandboxProfile,
  ui,
} from "@canopy/contracts";
import { enabledModules, type ModuleId } from "@canopy/domain";
import { deviceSidebarSettings, type DeviceSidebarValues } from "@canopy/domain/device-view";
import { devicePreferences } from "./device-preferences.svelte.ts";
import { appearanceState } from "./appearance-state.svelte.ts";
import type { WebAppearance } from "./theme-customization.ts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";
import { userTimeZone } from "#lib/shared/ui/date-time.ts";

/** Shown next to the settings: a write that hit a change from elsewhere, or one that failed. */
export interface SettingsNotice {
  readonly tone: "info" | "error";
  readonly text: string;
}

const userSchemas = {
  modules: ui.ModuleSettingsSchema,
  threadDefaults: ui.ThreadDefaultsSchema,
  modelFavorites: ui.ModelFavoritesSchema,
  composer: ui.ComposerSettingsSchema,
  textGeneration: ui.TextGenerationSettingsSchema,
  sidebar: ui.SidebarSettingsSchema,
  general: ui.GeneralSettingsSchema,
  threadRetention: ui.ThreadRetentionSettingsSchema,
  cliUpdates: ui.CliUpdateSettingsSchema,
  appUpdates: ui.AppUpdateSettingsSchema,
  agentToolDefaults: AgentToolSessionDefaultsSchema,
  sandboxProfiles: ui.SandboxProfilesSchema,
} as const;

type UserSection = keyof typeof userSchemas;

interface ServerSettings {
  user: ui.UserSettings;
  projects: Map<string, ui.ProjectSettings>;
}

/**
 * The user's and projects' settings. The gateway keeps them (docs/ui-api.md); this is a client of it:
 * loaded through the BFF, changed by writes, and kept current by the overview stream
 * (changes from other devices and tabs).
 *
 * A write replaces one section and names the version it started from. Writes run one at a time and
 * most changes show immediately. A conflict (409: changed elsewhere in between) reloads the settings
 * and retries the patch once.
 */
/**
 * Thread defaults on the wire leave out the agent roles opt-in: it has its own patch (agent-roles/save-setting.ts),
 * and the gateway keeps the stored value when a write omits it. A queued save of another default then never replays
 * a stale opt-in under a newer version.
 */
const withoutAgentRolesFlag = (defaults: ui.ThreadDefaults): ui.ThreadDefaults =>
  create(ui.ThreadDefaultsSchema, { ...defaults, agentRolesEnabled: undefined });

export class SettingsState {
  loaded = $state(false);
  user = $state.raw<ui.UserSettings>(create(ui.UserSettingsSchema));
  projects = $state.raw<ReadonlyMap<string, ui.ProjectSettings>>(new Map());
  notice = $state<SettingsNotice | undefined>(undefined);
  /** The gateway's attachment limits (the composer checks them before uploading); undefined = defaults. */
  attachmentLimits = $state.raw<ui.AttachmentLimits | undefined>(undefined);
  /** Writes queued or in flight. */
  saving = $state(0);
  #queue: Promise<void> = Promise.resolve();
  #timezoneSynced = false;
  /** What the gateway last confirmed (without changes still being written). */
  #server: ServerSettings = {
    user: create(ui.UserSettingsSchema),
    projects: new Map(),
  };

  get appearance(): WebAppearance {
    return appearanceState.values;
  }

  get threadDefaults(): ui.ThreadDefaults {
    return this.user.threadDefaults ?? create(ui.ThreadDefaultsSchema);
  }

  get sandboxProfiles(): readonly SandboxProfile[] {
    return this.user.sandboxProfiles?.profiles ?? [];
  }

  async saveSandboxProfile(profile: SandboxProfile, original?: SandboxProfile): Promise<boolean> {
    await this.#writeUser("sandboxProfiles", (current) => {
      const existing = current.profiles.find((item) => item.id === profile.id);

      if (original ? !existing || !equals(SandboxProfileSchema, existing, original) : existing) return current;

      if (existing && equals(SandboxProfileSchema, existing, profile)) return current;

      return {
        ...current,
        profiles: original
          ? current.profiles.map((item) => (item.id === profile.id ? profile : item))
          : [...current.profiles, profile],
      };
    });

    const saved = this.sandboxProfiles.find((item) => item.id === profile.id);

    return Boolean(saved && equals(SandboxProfileSchema, saved, profile));
  }

  async deleteSandboxProfile(profile: SandboxProfile): Promise<boolean> {
    await this.#writeUser("sandboxProfiles", (current) => {
      const existing = current.profiles.find((item) => item.id === profile.id);

      if (!existing || !equals(SandboxProfileSchema, existing, profile)) return current;

      return { ...current, profiles: current.profiles.filter((item) => item.id !== profile.id) };
    });

    return !this.sandboxProfiles.some((item) => item.id === profile.id);
  }

  get textGeneration(): ui.TextGenerationSettings {
    return this.user.textGeneration ?? create(ui.TextGenerationSettingsSchema);
  }

  get sidebar(): ui.SidebarSettings {
    return deviceSidebarSettings(this.user.sidebar, devicePreferences.view);
  }

  get enabledModules() {
    return enabledModules(this.user.modules);
  }

  moduleEnabled(module: ModuleId): boolean {
    return this.enabledModules.includes(module);
  }

  setFirstModule(module: ModuleId): Promise<void> {
    return this.#writeUser("modules", (current) => {
      const enabled = enabledModules(current);

      return {
        ...current,
        enabled: enabled.includes(module) ? [module, ...enabled.filter((id) => id !== module)] : enabled,
      };
    });
  }

  setModuleEnabled(module: ModuleId, on: boolean): Promise<void> {
    return this.#writeUser("modules", (current) => {
      const enabled = enabledModules(current);
      const others = enabled.filter((id) => id !== module);

      if (on && !enabled.includes(module)) return { ...current, enabled: [...enabled, module] };

      return { ...current, enabled: !on && others.length ? others : enabled };
    });
  }

  get general(): ui.GeneralSettings {
    return this.user.general ?? create(ui.GeneralSettingsSchema);
  }

  updateGeneral(change: Partial<Omit<ui.GeneralSettings, "$typeName">>): Promise<void> {
    return this.#writeUser("general", (current) => ({ ...current, ...change }));
  }

  updateCliUpdates(intervalMinutes: number | undefined): Promise<void> {
    return this.#writeUser("cliUpdates", () =>
      create(ui.CliUpdateSettingsSchema, { ...(intervalMinutes !== undefined && { intervalMinutes }) }),
    );
  }

  async updateAutoUpdate(autoUpdate: boolean): Promise<boolean> {
    await this.#writeUser("appUpdates", () => create(ui.AppUpdateSettingsSchema, { autoUpdate }));

    return this.#server.user.appUpdates?.autoUpdate === autoUpdate;
  }

  async updateAgentToolDefaults(
    change: AgentToolSessionDefaults,
    baseline: AgentToolSessionDefaults,
  ): Promise<boolean> {
    const desktop = change.desktop;
    const before = baseline.desktop;

    const allowPhysicalInput =
      desktop?.allowPhysicalInput === before?.allowPhysicalInput ? undefined : desktop?.allowPhysicalInput;

    const patch = (current: AgentToolSessionDefaults) => {
      if (!desktop || !before) return { ...current, ...change };

      return {
        ...current,
        desktop: create(DesktopSessionDefaultsSchema, {
          app: desktop.app === before.app ? current.desktop?.app : desktop.app,
          allowPhysicalInput: allowPhysicalInput ?? current.desktop?.allowPhysicalInput,
        }),
      };
    };

    // A conflict can include a revocation. Enabling physical input requires a fresh Save in that case.
    await this.#writeUser("agentToolDefaults", patch, allowPhysicalInput === true);
    const saved = this.#server.user.agentToolDefaults ?? create(AgentToolSessionDefaultsSchema);

    return equals(AgentToolSessionDefaultsSchema, saved, patch(saved));
  }

  async updateThreadRetention(archivedThreadDays: number): Promise<boolean> {
    await this.#writeUser("threadRetention", () => create(ui.ThreadRetentionSettingsSchema, { archivedThreadDays }));

    return this.#server.user.threadRetention?.archivedThreadDays === archivedThreadDays;
  }

  updateSidebar(change: Partial<DeviceSidebarValues>): void {
    devicePreferences.setView(change);
  }

  async pinThread(threadId: string, pinned: boolean): Promise<boolean> {
    await this.#writeUser("sidebar", (current) => ({
      ...current,
      pinnedThreadIds: pinned
        ? [...new Set([...current.pinnedThreadIds, threadId])]
        : current.pinnedThreadIds.filter((id) => id !== threadId),
    }));

    return Boolean(this.#server.user.sidebar?.pinnedThreadIds.includes(threadId)) === pinned;
  }

  pinBot(botId: string, pinned: boolean): Promise<void> {
    return this.#writeUser("sidebar", (current) => ({
      ...current,
      pinnedBotIds: pinned
        ? [...new Set([...current.pinnedBotIds, botId])]
        : current.pinnedBotIds.filter((id) => id !== botId),
    }));
  }

  updateTextGeneration(change: Partial<Omit<ui.TextGenerationSettings, "$typeName">>): Promise<void> {
    return this.#writeUser("textGeneration", (current) => ({ ...current, ...change }));
  }

  get modelFavorites(): readonly ui.FavoriteModel[] {
    return this.user.modelFavorites?.models ?? [];
  }

  /** What Enter does in the composer while a turn runs (Mod+Enter does the other). */
  get runningDelivery(): "steer" | "queue" {
    return this.user.composer?.runningDelivery === ui.MessageDelivery.QUEUE ? "queue" : "steer";
  }

  updateRunningDelivery(delivery: "steer" | "queue"): Promise<void> {
    return this.#writeUser("composer", () =>
      create(ui.ComposerSettingsSchema, {
        runningDelivery: delivery === "queue" ? ui.MessageDelivery.QUEUE : ui.MessageDelivery.STEER,
      }),
    );
  }

  projectDefaults(projectId: string): ui.ThreadDefaults {
    return this.projects.get(projectId)?.threadDefaults ?? create(ui.ThreadDefaultsSchema);
  }

  /** A change from the overview stream: newer versions replace what is here. */
  apply(update: ui.OverviewUpdate): void {
    const change = update.change;

    if (change.case === "mobileSnapshot" && change.value.settings) {
      this.#replace(change.value.settings);
      this.loaded = true;
      this.#syncDeviceTimezone();
    }

    if (change.case === "userSettings" && change.value.version > this.#server.user.version)
      this.#confirmUser(change.value);

    if (change.case === "projectSettings") {
      const known = this.#server.projects.get(change.value.projectId);

      if (!known || change.value.version > known.version) this.#confirmProject(change.value);
    }
  }

  async reload(): Promise<void> {
    this.#replace(decode(ui.GetSettingsResponseSchema, await requestJson("GET", "/api/settings")));
    this.loaded = true;
    this.#syncDeviceTimezone();
  }

  /** Once after the first full load; reconnects and stream updates never resync the device zone. */
  #syncDeviceTimezone(): void {
    if (this.#timezoneSynced) return;
    this.#timezoneSynced = true;
    const timezone = userTimeZone();

    if (!timezone || timezone === this.#server.user.timezone) return;
    void this.#enqueue(async () => {
      const before = this.#server.user;

      for (let attempt = 0; ; attempt++) {
        if (timezone === this.#server.user.timezone) return;

        try {
          const body = create(ui.UpdateUserSettingsRequestSchema, {
            timezone,
            expectedVersion: this.#server.user.version,
          });

          const response = await requestJson(
            "PUT",
            "/api/settings/user",
            encode(ui.UpdateUserSettingsRequestSchema, body),
          );

          const saved = decode(ui.UpdateUserSettingsResponseSchema, response).settings;

          if (saved && saved.version > this.#server.user.version) this.#confirmUser(saved);

          return;
        } catch (cause) {
          if (
            !(await this.#retryAfterConflict(
              cause,
              attempt,
              () => this.#server.user,
              before,
              ui.UserSettingsSchema,
              true,
            ))
          )
            return;
        }
      }
    }).catch(() => undefined);
  }

  updateAppearance(change: Partial<WebAppearance>): boolean {
    return appearanceState.update(change);
  }

  updateThreadDefaults(next: ui.ThreadDefaults): Promise<void> {
    return this.#writeUser("threadDefaults", () => next);
  }

  /** The favorite models of the model picker (the whole list, in order). */
  updateModelFavorites(models: readonly ui.FavoriteModel[]): Promise<void> {
    return this.#writeUser("modelFavorites", () => create(ui.ModelFavoritesSchema, { models: [...models] }));
  }

  updateProjectDefaults(projectId: string, next: ui.ThreadDefaults): Promise<void> {
    const show = () => {
      const known = this.projects.get(projectId) ?? create(ui.ProjectSettingsSchema, { projectId });
      this.projects = new Map(this.projects).set(projectId, { ...known, threadDefaults: next });
    };

    show();

    return this.#enqueue(async () => {
      const confirmed = () => this.#server.projects.get(projectId)?.threadDefaults ?? create(ui.ThreadDefaultsSchema);
      const before = confirmed();

      for (let attempt = 0; ; attempt++) {
        show();

        try {
          const body = create(ui.UpdateProjectSettingsRequestSchema, {
            projectId,
            threadDefaults: withoutAgentRolesFlag(next),
            expectedVersion: this.#server.projects.get(projectId)?.version ?? 0n,
          });

          const response = await requestJson(
            "PUT",
            `/api/settings/projects/${encodeURIComponent(projectId)}`,
            encode(ui.UpdateProjectSettingsRequestSchema, body),
          );

          const saved = decode(ui.UpdateProjectSettingsResponseSchema, response).settings;

          if (saved) this.#confirmProject(saved);

          return;
        } catch (cause) {
          if (!(await this.#retryAfterConflict(cause, attempt, confirmed, before, ui.ThreadDefaultsSchema))) return;
        }
      }
    });
  }

  dismissNotice(): void {
    this.notice = undefined;
  }

  #writeUser<S extends UserSection>(
    section: S,
    patch: (current: ui.UserSettings[S] & {}) => ui.UserSettings[S] & {},
    failOnConflict = false,
  ): Promise<void> {
    const schema: DescMessage = userSchemas[section];
    // SAFETY: `userSchemas` lists every section with the message type of that ui.UserSettings field, so a message of
    // `userSchemas[section]` is a value of `ui.UserSettings[S]`.
    const blank = () => create(schema) as ui.UserSettings[S] & {};
    const current = () => this.user[section] ?? blank();
    const confirmed = () => this.#server.user[section] ?? blank();
    const show = (next: ui.UserSettings[S] & {}) => (this.user = { ...this.user, [section]: next });
    // Show new shell policies and physical input opt-ins after the gateway confirms them.
    const optimistic = section !== "sandboxProfiles" && !failOnConflict;

    if (optimistic) show(patch(current()));

    return this.#enqueue(async () => {
      const before = confirmed();

      for (let attempt = 0; ; attempt++) {
        const base = optimistic ? current() : confirmed();
        const next = patch(base);

        if (optimistic) show(next);
        else if (next === base) return;

        try {
          const body = create(ui.UpdateUserSettingsRequestSchema, {
            [section]: next,
            expectedVersion: this.#server.user.version,
          });

          if (body.threadDefaults) body.threadDefaults = withoutAgentRolesFlag(body.threadDefaults);

          const response = await requestJson(
            "PUT",
            "/api/settings/user",
            encode(ui.UpdateUserSettingsRequestSchema, body),
          );

          const saved = decode(ui.UpdateUserSettingsResponseSchema, response).settings;

          if (saved && saved.version > this.#server.user.version) this.#confirmUser(saved);

          return;
        } catch (cause) {
          if (failOnConflict && cause instanceof HttpError && cause.status === 409) {
            await this.reload().catch(() => undefined);
            throw cause;
          }

          if (!(await this.#retryAfterConflict(cause, attempt, confirmed, before, schema, !optimistic))) {
            this.user = { ...this.user, [section]: this.#server.user[section] };

            return;
          }
        }
      }
    });
  }

  /**
   * After a failed write: on the first conflict reload and say so when the section itself changed
   * elsewhere (`section` = what the gateway has now, `before` = what it had when the write started;
   * true = try again); otherwise report the failure and show what the gateway has.
   */
  async #retryAfterConflict<D extends DescMessage>(
    cause: unknown,
    attempt: number,
    section: () => MessageShape<D>,
    before: MessageShape<D>,
    schema: D,
    silent = false,
  ): Promise<boolean> {
    const conflict = cause instanceof HttpError && cause.status === 409;

    try {
      await this.reload();
    } catch {
      // keep what is shown; the stream or the next write catches up
    }

    if (conflict && attempt === 0) {
      if (!silent && !equals(schema, section(), before))
        this.notice = {
          tone: "info",
          text: "These settings were just changed on another device. Your change was applied on top.",
        };

      return true;
    }

    if (!silent)
      this.notice = {
        tone: "error",
        text: `Could not save the change: ${cause instanceof Error ? cause.message : "unknown error"}`,
      };

    return false;
  }

  #enqueue(job: () => Promise<void>): Promise<void> {
    this.saving += 1;
    const run = this.#queue.then(job).finally(() => (this.saving -= 1));
    this.#queue = run.catch(() => undefined);

    return run;
  }

  #confirmUser(settings: ui.UserSettings): void {
    this.#server.user = settings;
    this.user = settings;

    if (settings.attachmentLimits) this.attachmentLimits = settings.attachmentLimits;
  }

  #confirmProject(settings: ui.ProjectSettings): void {
    this.#server.projects.set(settings.projectId, settings);
    this.projects = new Map(this.projects).set(settings.projectId, settings);
  }

  #replace(settings: ui.GetSettingsResponse): void {
    if (settings.attachmentLimits) this.attachmentLimits = settings.attachmentLimits;

    if (settings.user) this.#confirmUser(settings.user);
    this.#server.projects = new Map(settings.projects.map((p) => [p.projectId, p]));
    this.projects = new Map(this.#server.projects);
  }
}

const KEY = Symbol("settings");
export const provideSettings = (state: SettingsState) => setContext(KEY, state);
export const useSettings = () => getContext<SettingsState>(KEY);
