import type { ui } from "@canopy/contracts";
import { effortDisplayName } from "@canopy/domain/model-name";
import { findOption, modelOptions, profileCatalog, type ModelOption } from "#lib/features/models/catalog.ts";
import { instanceValue, providerKeyOf } from "#lib/features/threads/providers.ts";
import { roleInstance } from "./roles.ts";

/** All enabled instances of this project's workers, including their last reported models while offline. */
export function projectRoleModelOptions(
  project: ui.Project,
  workers: readonly ui.Worker[],
  catalogs: ReadonlyMap<string, ui.WorkerModels>,
  threads: Iterable<ui.Thread>,
): ModelOption[] {
  const workerIds = new Set(project.workspaces.map((workspace) => workspace.workerId));
  const recent = [...threads].filter((thread) => thread.projectId === project.id);
  const options = new Map<string, ModelOption>();

  for (const worker of workers) {
    if (!workerIds.has(worker.id)) continue;
    const catalog = catalogs.get(worker.id);

    for (const instance of worker.providerInstances) {
      const provider = providerKeyOf(instance.harness);

      if (!provider || !instance.enabled) continue;
      const only = { provider, profileId: instanceValue(instance) };
      const listing = profileCatalog(catalog, provider, only.profileId);

      if (listing?.models.length && listing.models.every((model) => model.hidden)) continue;
      const entries = modelOptions({ worker, catalog, threads: recent, only });

      for (const option of entries) {
        const previous = options.get(option.key);

        if (!previous || (previous.origin !== "catalog" && option.origin === "catalog"))
          options.set(option.key, option);
      }
    }
  }

  return [...options.values()];
}

/** Show the configured preset even when no project worker currently reports the model. */
export function rolePresetSummary(role: ui.ProjectAgentRole, options: readonly ModelOption[]): string {
  const instance = roleInstance(role);
  const option = instance && findOption(options, instance.provider, instance.profileId, role.model);
  const model = role.model ? option?.name || role.model : role.provider ? "Provider default" : "Thread's model";

  return [option?.profileName || role.provider, model, role.effort && effortDisplayName(role.effort)]
    .filter(Boolean)
    .join(" · ");
}
