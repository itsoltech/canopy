import { useMemo } from "react";
import type { bots, ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { settingsSectionMethods } from "@canopy/ui/settings";
import { useOverview } from "../../state/overview";
import { modelSections } from "../models/catalog";
import { useSettingsResource } from "../settings/resource";
import { resolveBotCreationModel, selectBotModel } from "./bot-creation-models";

function workerSections(worker: ui.Worker, models: ui.WorkerModels | undefined) {
  return modelSections(worker, models?.profiles ?? []).map((section) => {
    const instance = worker.providerInstances.find(
      (item) => item.harness === section.provider && item.id === (section.profileId || "native"),
    );

    const status = instance?.status;
    const account = status?.account ?? instance?.account;

    if (
      (status && (!status.reported || !status.synced)) ||
      account?.state === "signed_out" ||
      account?.state === "expired" ||
      account?.state === "error"
    )
      return { ...section, choices: [] };

    return section;
  });
}

export function useBotCreationModel(draft: bots.BotConfiguration, placementChosen: boolean, enabled: boolean) {
  const { workers, loaded } = useOverview();

  const capabilities = useSettingsResource(
    "GetClientCapabilities",
    (api, signal) => api.getClientCapabilities({}, { signal }),
    enabled,
  );

  const methods = capabilities.data?.methods;
  const supported = !!methods?.includes("CreateBot") && methods.includes("ListModels");

  const catalog = useSettingsResource(
    "ListModels:all",
    (api, signal) => api.listModels({}, { signal }),
    enabled && supported,
  );

  const homeWorkers = useMemo(() => workers.filter((worker) => !worker.nodeId && !splitId(worker.id).node), [workers]);

  const reports = useMemo(
    () =>
      homeWorkers
        .filter((worker) => worker.online)
        .map((worker) => ({
          workerId: worker.id,
          sections: workerSections(
            worker,
            catalog.data?.workers.find((entry) => entry.workerId === worker.id),
          ),
        })),
    [homeWorkers, catalog.data],
  );

  // Typing a name or instructions never needs to intersect worker catalogs again.
  const { workerId, provider, providerInstance, model } = draft;

  const {
    choice,
    sections,
    workerId: assigned,
  } = useMemo(
    () => resolveBotCreationModel({ workerId, provider, providerInstance, model }, reports, placementChosen),
    [workerId, provider, providerInstance, model, reports, placementChosen],
  );

  const config = choice && !model ? selectBotModel({ ...draft, workerId: assigned }, choice) : draft;

  let issue = "";
  let setup: "workers" | "providers" | undefined;

  if (capabilities.error) issue = "Could not check bot availability. Check your connection.";
  else if (methods && !supported) issue = "Update your gateway to create bots here.";
  else if (catalog.error) issue = "Could not load models. Check your connection.";
  else if (!loaded || catalog.initialLoading || capabilities.initialLoading) issue = "Checking available models…";
  else if (!reports.length) {
    issue = "Connect a worker to run your bot.";
    setup = "workers";
  } else if (draft.workerId && !reports.some((report) => report.workerId === draft.workerId))
    issue = "This worker is offline. Choose another in More options.";
  else if (!choice && (draft.model || placementChosen)) issue = "Choose an available worker and model in More options.";
  else if (!choice) {
    issue = "Set up Claude, Codex, or Grok to run your bot.";
    setup = "providers";
  } else if (
    (config.effort && !choice.efforts.includes(config.effort)) ||
    (config.serviceTier && config.serviceTier !== "default" && !choice.serviceTiers.includes(config.serviceTier))
  )
    issue = "This model’s settings changed. Choose a new effort or speed in More options.";

  return {
    config,
    sections,
    homeWorkers,
    issue,
    setup,
    canOpen(section: "workers" | "providers" | "connectors" | "github") {
      const href: keyof typeof settingsSectionMethods = `/settings/${section}`;

      return !capabilities.error && settingsSectionMethods[href].every((method) => methods?.includes(method));
    },
    reload: capabilities.error ? capabilities.reload : supported && catalog.error ? catalog.reload : undefined,
  };
}
