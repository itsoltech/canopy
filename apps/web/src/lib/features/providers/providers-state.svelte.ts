import { ui, type ModelInfo } from "@canopy/contracts";
import { SvelteSet } from "svelte/reactivity";
import { profileCatalog } from "#lib/features/models/catalog.ts";
import { refreshWorkerModels } from "#lib/features/models/model-catalog.svelte.ts";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";
import {
  draftOf,
  harnessKey,
  instanceKeyOf,
  listInstances,
  providerCall,
  saveRequest,
  type InstanceDraft,
} from "./instances.ts";

/**
 * The Providers page's data: every global instance with its state per worker, and the workers' full model catalogs
 * (without the instances' choices, so hidden models can be shown again). Seeded by the page load, then kept current
 * by its own calls: after every change, and when a worker reports again (the page watches the overview).
 */
export class ProvidersState {
  instances = $state.raw<ui.ProviderInstance[]>([]);
  catalogs = $state.raw<readonly ui.WorkerModels[]>([]);
  /** When the workers were last asked to check again (Refresh). */
  checkedAt = $state.raw<Date | undefined>();
  refreshing = $state(false);
  readonly refreshingModels = new SvelteSet<string>();
  /** Why the last refresh skipped workers. */
  skipped = $state.raw<readonly string[]>([]);
  private readonly definitionWrites = new Map<string, Promise<ui.ProviderInstance>>();

  constructor(
    initial: { instances: ui.ProviderInstance[]; catalogs: readonly ui.WorkerModels[] },
    readonly gatewayScope: string,
  ) {
    this.instances = initial.instances;
    this.catalogs = initial.catalogs;
  }

  find(key: string | undefined): ui.ProviderInstance | undefined {
    return key ? this.instances.find((i) => instanceKeyOf(i) === key) : undefined;
  }

  /** An instance as a call returned it. */
  put(instance: ui.ProviderInstance | undefined): void {
    if (!instance) return;
    const key = instanceKeyOf(instance);
    const current = this.find(key);

    if (current && current.revision > instance.revision) return;
    this.instances = current
      ? this.instances.map((i) => (instanceKeyOf(i) === key ? instance : i))
      : [...this.instances, instance];
  }

  // Keep writes ordered even if the user switches away while a save is in flight.
  async saveDefinition(base: ui.ProviderInstance, edits: Partial<InstanceDraft>): Promise<ui.ProviderInstance> {
    const key = instanceKeyOf(base);
    const previous = this.definitionWrites.get(key);

    const save = async (stored: ui.ProviderInstance) => {
      const request = saveRequest(
        { ...draftOf(stored), ...edits },
        { creating: false, expectedRevision: stored.revision },
      );

      const { instance } = await providerCall("save", request, undefined, undefined, this.gatewayScope);

      if (!instance) throw new Error("The gateway did not return the saved settings.");
      this.put(instance);

      return instance;
    };

    const write = previous ? previous.then(save, () => save(base)) : save(base);
    this.definitionWrites.set(key, write);

    try {
      return await write;
    } finally {
      if (this.definitionWrites.get(key) === write) this.definitionWrites.delete(key);
    }
  }

  async reload(): Promise<void> {
    this.applyList(await listInstances(this.gatewayScope));
  }

  private applyList(instances: ui.ProviderInstance[]) {
    const existing = new Map(this.instances.map((instance) => [instanceKeyOf(instance), instance]));
    this.instances = instances.map((instance) => {
      const current = existing.get(instanceKeyOf(instance));

      return current && current.revision > instance.revision ? current : instance;
    });
  }

  updateUsage(worker: ui.Worker): void {
    this.instances = this.instances.map((instance) => ({
      ...instance,
      workers: instance.workers.map((on) =>
        on.workerId === worker.id
          ? {
              ...on,
              usage: worker.providerInstances.find((i) => i.harness === instance.harness && i.id === instance.id)
                ?.usage,
            }
          : on,
      ),
    }));
  }

  /** Full catalogs again: of the named workers only (a new report), or of every worker. */
  async reloadModels(workerIds?: readonly string[]): Promise<void> {
    if (!workerIds) {
      this.catalogs = decode(ui.ListModelsResponseSchema, await requestJson("GET", "/api/models?unfiltered=1")).workers;

      return;
    }

    const read = (workerId: string) =>
      requestJson("GET", `/api/models?unfiltered=1&workerId=${encodeURIComponent(workerId)}`).then(
        (json) => decode(ui.ListModelsResponseSchema, json).workers,
      );

    const fresh = (await Promise.all(workerIds.map(read))).flat();
    const ids = new Set(workerIds);
    this.catalogs = [...this.catalogs.filter((c) => !ids.has(c.workerId)), ...fresh];
  }

  /** Versions, availability and logins checked again on the online workers. */
  async refresh(): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;

    try {
      const response = await providerCall("refresh", {}, 75_000);
      this.applyList(response.instances);
      this.skipped = response.skipped;
      this.checkedAt = new Date();
      await this.reloadModels().catch(() => {});
    } finally {
      this.refreshing = false;
    }
  }

  /** Refresh this instance and keep the worker's full unfiltered catalog, including partial results. */
  async refreshModels(worker: ui.Worker, instance: ui.ProviderInstance): Promise<string> {
    this.refreshingModels.add(worker.id);

    try {
      const fresh = await refreshWorkerModels(worker.id, { provider: instance.harness, profileId: instance.id }, true);
      this.catalogs = [...this.catalogs.filter((c) => c.workerId !== worker.id), fresh];
      const profile = profileCatalog(fresh, harnessKey(instance.harness), instance.id);
      const detail = profile?.detail ?? "The worker did not report this instance.";

      return detail ? `${worker.name} — ${detail}` : "";
    } catch (error) {
      return `${worker.name} — ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      this.refreshingModels.delete(worker.id);
    }
  }

  /** The catalog models of an instance: on one worker, or merged over all its workers. */
  models(instance: ui.ProviderInstance, workerId: string | undefined): ModelInfo[] {
    const lists = this.catalogs
      .filter((c) => !workerId || c.workerId === workerId)
      .flatMap((c) =>
        c.profiles.filter(
          (p) => harnessKey(p.provider) === harnessKey(instance.harness) && (p.profileId || "native") === instance.id,
        ),
      );

    const seen = new Set<string>();

    return lists.flatMap((l) => l.models).filter((m) => !seen.has(m.id) && seen.add(m.id));
  }
}
