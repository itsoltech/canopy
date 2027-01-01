import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { sandboxProfileProblem } from "#lib/features/threads/sandbox-profiles.ts";
import { fullAutoAvailable, isPermissionModeAvailable, permissionKey } from "#lib/features/threads/labels.ts";
import { getContext, setContext } from "svelte";
import { ui } from "@canopy/contracts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";
import { instanceValue, providerKeyOf, profileIdValue } from "#lib/features/threads/providers.ts";
import { modelOptions, profileCatalog, threadModelOptions, type ModelOption } from "./catalog.ts";

export type ModelRefreshTarget = Pick<ui.ListModelsRequest, "provider" | "profileId">;

/** The gateway waits up to 90 s for this worker to list its models. Settings also need hidden models. */
export async function refreshWorkerModels(
  workerId: string,
  target?: ModelRefreshTarget,
  unfiltered = false,
): Promise<ui.WorkerModels> {
  const json = await requestJson("POST", "/api/models", { workerId, ...target, unfiltered }, 100_000);
  const worker = decode(ui.ListModelsResponseSchema, json).workers.find((w) => w.workerId === workerId);

  if (!worker) throw new Error("The worker did not report a model list. Check its connection, then retry.");

  return worker;
}

/**
 * The model catalog of every worker (`ListModels`): per provider and profile the models it offers, as the
 * worker last reported them. Loaded through the BFF, kept current by `OverviewUpdate.models` (sent after
 * every config change and refresh) and reloaded after a gap in the stream. `refresh` asks a worker again.
 */
export class ModelCatalogState {
  /** Catalog by worker id. */
  workers = $state.raw<ReadonlyMap<string, ui.WorkerModels>>(new Map());
  /** Workers whose list is being read again. */
  refreshing = $state.raw<ReadonlySet<string>>(new Set());
  /** Why the last refresh of a worker failed (cleared by the next one). */
  errors = $state.raw<ReadonlyMap<string, string>>(new Map());

  constructor(initial: ui.ListModelsResponse | undefined) {
    if (initial) this.#replace(initial);
  }

  of(workerId: string): ui.WorkerModels | undefined {
    return this.workers.get(workerId);
  }

  apply(update: ui.OverviewUpdate): void {
    if (update.change.case === "models") this.#set(update.change.value);

    if (update.change.case === "linkedReadCompleted" && update.change.value === "ListModels")
      void this.reload().catch(() => {});
  }

  async reload(): Promise<void> {
    this.#replace(decode(ui.ListModelsResponseSchema, await requestJson("GET", "/api/models")));
  }

  /** Lists the worker's models again (it must be online); the result also arrives through the stream. */
  async refresh(workerId: string, target?: ModelRefreshTarget): Promise<void> {
    if (this.refreshing.has(workerId)) return;
    this.refreshing = new Set(this.refreshing).add(workerId);
    this.errors = without(this.errors, workerId);

    try {
      this.#set(await refreshWorkerModels(workerId, target));
    } catch (cause) {
      this.errors = new Map(this.errors).set(
        workerId,
        cause instanceof Error ? cause.message : "Could not refresh the models",
      );
    } finally {
      const next = new Set(this.refreshing);
      next.delete(workerId);
      this.refreshing = next;
    }
  }

  #set(worker: ui.WorkerModels): void {
    this.workers = new Map(this.workers).set(worker.workerId, worker);
  }

  #replace(response: ui.ListModelsResponse): void {
    this.workers = new Map(response.workers.map((w) => [w.workerId, w]));
  }
}

function without<V>(map: ReadonlyMap<string, V>, key: string): ReadonlyMap<string, V> {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);

  return next;
}

const KEY = Symbol("model-catalog");
export const provideModelCatalog = (state: ModelCatalogState) => setContext(KEY, state);
export const useModelCatalog = () => getContext<ModelCatalogState>(KEY);

/**
 * Keep the active profile's models and any eligible switch targets current with the worker catalog.
 */
export interface ThreadModels {
  readonly options: ModelOption[];
  readonly current: ModelOption | undefined;
}

export function useThreadModels(
  source: () => { thread: ui.Thread; worker: ui.Worker | undefined; allowSwitch?: boolean },
): ThreadModels {
  const overview = useOverview();
  const catalog = useModelCatalog();
  const gateway = useGatewayCapabilities();

  const offer = $derived.by(() => {
    const { thread, worker, allowSwitch } = source();

    const sources = {
      worker,
      catalog: catalog.of(thread.workerId),
      threads: [...overview.threads.values()],
    };

    const own = threadModelOptions(thread, sources);

    if (!allowSwitch || !thread.canSwitchProvider || !worker?.online) return own;

    // A linked home and the gateway forwarding this RPC can run different versions.
    if (thread.nodeId && !gateway?.methods?.includes("SwitchThreadProvider")) return own;

    const alternatives = modelOptions({
      ...sources,
      includeInstance: (instance) => {
        const provider = instance.harness;
        const profileId = instanceValue(instance);

        if (provider === thread.provider && profileId === profileIdValue(thread.providerProfileId)) return false;
        const mode = permissionKey(thread.permissionMode);

        if (!isPermissionModeAvailable(mode, fullAutoAvailable(provider, worker.os), provider)) return false;
        const binding = thread.sandboxProfile;

        if (binding && (!binding.profile || sandboxProfileProblem({ worker, provider, profileId }, binding.profile)))
          return false;
        const key = providerKeyOf(provider);
        const list = key && profileCatalog(sources.catalog, key, profileId);

        return !list?.models.length || list.models.some((model) => !model.hidden);
      },
    });

    return { ...own, options: [...own.options, ...alternatives] };
  });

  return {
    get options() {
      return offer.options;
    },
    get current() {
      return offer.current;
    },
  };
}
