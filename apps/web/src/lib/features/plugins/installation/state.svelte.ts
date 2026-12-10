import { browser } from "$app/env";
import { isPluginSettingValue, type PluginSettingValue } from "@canopy/domain/plugin-package";
import type { DesktopPluginWidgetPlacement } from "@canopy/ui/desktop";
import { Schema } from "effect";
import { ApprovedPluginPreferences } from "../settings/preferences.svelte.ts";
import { defaultWidgetPlacement, StoredWidgetPlacement } from "../settings/preferences.ts";
import { loadPluginInventory, type PluginApprovals, type PluginInstallation } from "./inventory.ts";
import { matchesRepositorySource, stagePluginPackage } from "./package-records.ts";
import { PluginImportError, readPluginPackage, type PluginPackage } from "./package.ts";
import { fetchPluginRepository } from "./repository-client.ts";
import {
  MAX_ACTIVE_PLUGINS,
  openPluginStorage,
  readPluginStorage,
  updatePluginStorage,
  type PluginStorageChange,
  type StoredPackage,
  type StoredProfile,
} from "./storage.ts";

export type { PluginPackage } from "./package.ts";

export type { PluginInstallation } from "./inventory.ts";

interface Context {
  readonly scope: string;
  readonly database: Promise<IDBDatabase>;
  readonly channel: BroadcastChannel;
  readonly cache: Map<string, PluginPackage>;
  readonly background: boolean;
  approvals: PluginApprovals;
  refresh: number;
  revoking: number;
  blockExecution: boolean;
}

const noPackages: readonly PluginPackage[] = Object.freeze([]);
const unavailable = "Could not open plugin storage. Allow local storage for Canopy, then reload.";
const changed = "Plugin settings changed. Review the current package and try again.";
const saveFailed = "Could not save plugin settings. Check local storage, then try again.";

class PluginStorageWriteError extends PluginImportError {}

type WidgetPlacementPatch =
  | Pick<DesktopPluginWidgetPlacement, "enabled">
  | { readonly display: number | undefined }
  | Pick<DesktopPluginWidgetPlacement, "x">
  | Pick<DesktopPluginWidgetPlacement, "y">;

function recoveryUrl() {
  return location.pathname === "/settings/plugins" && new URLSearchParams(location.search).get("safe") === "1";
}

let recovery = browser && recoveryUrl();

class PluginInstallations {
  #close?: () => void;
  #context?: Context;
  #all = $state.raw<readonly PluginInstallation[]>([]);
  #active = $state.raw(noPackages);
  #backgroundApproved = $state.raw(noPackages);
  readonly #preferences = new ApprovedPluginPreferences();

  ready = $state(false);
  safeMode = $state(false);
  revision = $state(0);
  contextVersion = $state(0);
  error = $state("");

  get all() {
    return this.#all;
  }

  get active(): readonly PluginPackage[] {
    return this.#active;
  }

  get backgroundApproved(): readonly PluginPackage[] {
    return this.#backgroundApproved;
  }

  settingsFor(plugin: PluginPackage) {
    return this.#preferences.settingsFor(plugin);
  }

  widgetPlacementFor(plugin: PluginPackage): DesktopPluginWidgetPlacement {
    return this.#preferences.widgetPlacementFor(plugin);
  }

  init(scope: string): () => void {
    this.#close?.();
    this.contextVersion++;

    if (!browser || !scope) return () => undefined;

    if (recoveryUrl()) recovery = true;
    this.safeMode = recovery;

    if (!globalThis.indexedDB || !globalThis.BroadcastChannel) {
      this.error = unavailable;

      return () => undefined;
    }

    let channel: BroadcastChannel;

    try {
      channel = new BroadcastChannel(`canopy-frontend-plugins:${scope}`);
    } catch {
      this.error = unavailable;

      return () => undefined;
    }

    const context: Context = {
      scope,
      database: openPluginStorage(),
      channel,
      cache: new Map(),
      background: Boolean(window.canopyDesktop?.pluginWidgets),
      approvals: new Map(),
      refresh: 0,
      revoking: 0,
      blockExecution: false,
    };

    this.#context = context;

    const refresh = (invalidate = false) => {
      if (invalidate) this.#stopExecution();
      void this.#refresh(context);
    };

    channel.onmessage = (event: MessageEvent) => {
      if (event.data === "approval") refresh(true);
      else if (event.data === "import" || event.data === "preferences" || event.data === "repository") refresh();
    };

    const resume = () => {
      if (!document.hidden || context.background) refresh();
    };

    const visibility = () => {
      if (document.hidden) {
        if (!context.background) context.refresh++;
        this.#active = noPackages;
      } else resume();
    };

    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", visibility);
    refresh();

    const cleanup = () => {
      if (this.#context !== context) return;
      this.#context = undefined;
      this.#close = undefined;
      this.#stopExecution();
      this.#preferences.replace(new Map());
      this.#all = [];
      this.ready = false;
      this.safeMode = false;
      this.revision = 0;
      this.error = "";
      channel.close();
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", visibility);
      void context.database.then(
        (database) => database.close(),
        () => undefined,
      );
    };

    this.#close = cleanup;

    return cleanup;
  }

  async importFile(file: File, expectedDigest?: string): Promise<string> {
    const context = this.#requireContext();
    const plugin = await readPluginPackage(file, expectedDigest);
    await this.#update(context, (profile) => stagePluginPackage(profile, plugin, file, file.name), {
      verified: plugin,
    });

    return plugin.digest;
  }

  async importRepository(url: string): Promise<string> {
    const context = this.#requireContext();
    const result = await fetchPluginRepository(url.trim());

    if (!result)
      throw new PluginImportError("Could not load a plugin from the repository. Check the URL and try again.");
    const { plugin, archive, repository } = result;
    await this.#update(
      context,
      (profile) => stagePluginPackage(profile, plugin, archive, `${plugin.manifest.id}.zip`, repository),
      { verified: plugin },
    );

    return plugin.digest;
  }

  async checkRepositoryUpdate(item: PluginInstallation): Promise<string | undefined> {
    const context = this.#requireContext();
    const { repository, id, digest } = item;

    if (!repository || !item.package || !this.#all.includes(item)) throw new PluginImportError(changed);
    const approvedAt = context.approvals.get(digest)?.revision ?? null;
    const result = await fetchPluginRepository(repository.url, repository);
    const updated = result && result.plugin.digest !== digest ? result.plugin.digest : undefined;

    await this.#update(
      context,
      (profile) => {
        const current = profile.packages.find((pkg) => pkg.digest === digest);

        if (
          current?.id !== id ||
          current.approvedAt !== approvedAt ||
          !matchesRepositorySource(current.repository, repository)
        )
          throw new PluginImportError(changed);

        if (!result) return profile.packages;
        const { plugin, archive, repository: next } = result;

        if (plugin.manifest.id !== id) {
          throw new PluginImportError("The repository package has a different plugin ID. Check the repository.");
        }

        return stagePluginPackage(profile, plugin, archive, `${id}.zip`, next, updated !== undefined);
      },
      { verified: result?.plugin, kind: updated ? "approval" : "repository" },
    );

    return updated;
  }

  async activate(plugin: PluginPackage, revision: number): Promise<void> {
    const context = this.#requireContext();

    if (this.safeMode || context.blockExecution || context.revoking) {
      throw new PluginImportError("Reload Canopy without safe mode to activate plugins.");
    }

    if (!this.#all.some((item) => item.package === plugin)) throw new PluginImportError(changed);

    const decide = (profile: StoredProfile) => {
      const selected = profile.packages.find((item) => item.digest === plugin.digest);

      if (revision !== profile.revision || !selected || selected.id !== plugin.manifest.id) {
        throw new PluginImportError(changed);
      }

      if (selected.approvedAt !== null) return profile.packages;

      const activeOthers = profile.packages.filter(
        (item) => item.approvedAt !== null && item.id !== plugin.manifest.id,
      );

      if (activeOthers.length >= MAX_ACTIVE_PLUGINS) {
        throw new PluginImportError("Canopy can run four plugins at once. Disable one, then activate this package.");
      }

      return profile.packages.map((item) =>
        item.id === plugin.manifest.id
          ? { ...item, approvedAt: item.digest === plugin.digest ? profile.revision + 1 : null }
          : item,
      );
    };

    const previous = (context.background ? this.#backgroundApproved : this.#active).find(
      (item) => item.manifest.id === plugin.manifest.id && item.digest !== plugin.digest,
    );

    if (previous) await this.#revoke(decide, previous.digest);
    else await this.#update(context, decide);
  }

  disable(digest: string): Promise<void> {
    return this.#revoke(
      (profile) => profile.packages.map((item) => (item.digest === digest ? { ...item, approvedAt: null } : item)),
      digest,
    );
  }

  remove(digest: string): Promise<void> {
    return this.#revoke((profile) => profile.packages.filter((item) => item.digest !== digest), digest);
  }

  disableAll(): Promise<void> {
    return this.#revoke((profile) => profile.packages.map((item) => ({ ...item, approvedAt: null })));
  }

  async setSetting(plugin: PluginPackage, id: string, value: PluginSettingValue): Promise<void> {
    const field = plugin.manifest.contributions.settings?.fields.find((field) => field.id === id);

    if (!field || !isPluginSettingValue(field, value)) {
      throw new PluginImportError(
        field?.type === "text"
          ? "Enter up to 200 plain-text characters on one line."
          : "Choose a valid value for this setting.",
      );
    }

    await this.#updatePreferences(plugin, (item) => ({
      ...item,
      settings: { ...item.settings, [id]: value },
    }));
  }

  async setWidgetPlacement(plugin: PluginPackage, patch: WidgetPlacementPatch): Promise<void> {
    if (!this.#context?.background || !plugin.manifest.contributions.desktopWidget) {
      throw new PluginImportError("Open Canopy Desktop to change widget settings.");
    }

    const toggles = "enabled" in patch;

    if (toggles && !patch.enabled) this.#preferences.disableLocally(plugin);

    await this.#updatePreferences(plugin, (item) => {
      const { display, ...placement } = { ...defaultWidgetPlacement, ...item.widgetPlacement, ...patch };
      const next = display === undefined ? placement : { ...placement, display };

      if (!Schema.is(StoredWidgetPlacement)(next)) throw new PluginImportError("Choose a valid widget position.");

      return { ...item, widgetPlacement: next };
    });

    if (toggles && patch.enabled) this.#preferences.allowLocally(plugin);
  }

  async #updatePreferences(plugin: PluginPackage, update: (item: StoredPackage) => StoredPackage) {
    const context = this.#requireContext();
    const approval = context.approvals.get(plugin.digest);

    if (approval?.package !== plugin || !this.#active.includes(plugin)) throw new PluginImportError(changed);

    await this.#update(
      context,
      (profile) => {
        if (context.revoking || context.blockExecution || this.safeMode) throw new PluginImportError(changed);
        const current = profile.packages.find(({ digest }) => digest === plugin.digest);

        if (current?.approvedAt !== approval.revision) throw new PluginImportError(changed);

        return profile.packages.map((item) => (item === current ? update(item) : item));
      },
      { kind: "preferences" },
    );
  }

  #stopExecution(digest?: string) {
    this.#active = withoutDigest(this.#active, digest);
    this.#backgroundApproved = withoutDigest(this.#backgroundApproved, digest);
  }

  async #revoke(update: (profile: StoredProfile) => readonly StoredPackage[], digest?: string): Promise<void> {
    const context = this.#requireContext();
    context.revoking++;
    context.refresh++;
    this.#stopExecution(digest);

    try {
      await this.#update(context, update);
    } catch (error) {
      if (error instanceof PluginStorageWriteError) {
        context.blockExecution = true;

        if (context === this.#context) {
          this.safeMode = true;
          this.#stopExecution();
        }
      }

      throw error;
    } finally {
      context.revoking--;

      if (context === this.#context) await this.#refresh(context);
    }
  }

  #requireContext() {
    if (!this.ready || !this.#context) throw new PluginImportError(unavailable);

    return this.#context;
  }

  async #update(
    context: Context,
    update: (profile: StoredProfile) => readonly StoredPackage[],
    { verified, kind = "approval" }: { verified?: PluginPackage | undefined; kind?: PluginStorageChange } = {},
  ) {
    try {
      const database = await context.database;

      if (context !== this.#context) throw new PluginImportError(changed);
      let written = false;

      const saved = await updatePluginStorage(
        database,
        context.scope,
        (profile) => {
          if (context !== this.#context) throw new PluginImportError(changed);

          const packages = update(profile);
          written = packages !== profile.packages;

          return packages;
        },
        kind,
      );

      if (context === this.#context) {
        if (written) context.channel.postMessage(kind === "approval" && verified ? "import" : kind);

        if (verified && !context.cache.has(verified.digest)) context.cache.set(verified.digest, verified);

        if (!context.revoking) await this.#refresh(context, saved.revision);
      }
    } catch (error) {
      if (error instanceof PluginImportError) throw error;
      throw new PluginStorageWriteError(saveFailed);
    }
  }

  async #refresh(context: Context, expectedRevision = this.revision) {
    const refresh = ++context.refresh;
    const isCurrent = () => context === this.#context && refresh === context.refresh;

    try {
      const database = await context.database;
      const saved = await readPluginStorage(database, context.scope);

      if (!isCurrent()) return;

      if (saved.revision < expectedRevision) throw new Error("Plugin storage revision moved backwards");
      this.revision = saved.revision;
      const inventory = await loadPluginInventory(saved, context.cache, context.approvals, isCurrent);

      if (!isCurrent() || !inventory) return;
      const { all, approvals } = inventory;

      const preferences = new Map<PluginPackage, ReturnType<ApprovedPluginPreferences["resolve"]>>();

      for (const { digest, settings, widgetPlacement } of saved.packages) {
        const approval = approvals.get(digest);

        if (approval)
          preferences.set(approval.package, this.#preferences.resolve(approval.package, settings, widgetPlacement));
      }

      context.approvals = approvals;
      this.#all = all;
      this.#preferences.replace(preferences);
      this.error = "";
      this.ready = true;

      if (this.safeMode || context.revoking || context.blockExecution) return;
      const active = Array.from(approvals.values(), (approval) => approval.package);

      if (!document.hidden) this.#active = reuseList(this.#active, active);

      if (context.background) this.#backgroundApproved = reuseList(this.#backgroundApproved, active);
    } catch {
      if (!isCurrent()) return;
      this.#stopExecution();
      this.ready = false;
      this.error = unavailable;
    }
  }
}

function reuseList(current: readonly PluginPackage[], next: readonly PluginPackage[]): readonly PluginPackage[] {
  if (next.length === current.length && next.every((plugin, index) => plugin === current[index])) return current;

  return next.length ? Object.freeze(next) : noPackages;
}

function withoutDigest(plugins: readonly PluginPackage[], digest?: string): readonly PluginPackage[] {
  return digest === undefined
    ? noPackages
    : reuseList(
        plugins,
        plugins.filter((plugin) => plugin.digest !== digest),
      );
}

export const pluginInstallations = new PluginInstallations();
