import { useMemo, useState } from "react";
import type { bots, ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { useOverview } from "../../state/overview";
import { modelSections } from "../models/catalog";
import { useSettingsResource } from "../settings/resource";
import { resolveBotCreationModel } from "./bot-creation-models";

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

export function useBotCreationModel(draft: bots.BotConfiguration) {
  const { workers, loaded } = useOverview();
  const catalog = useSettingsResource("ListModels:all", (api) => api.listModels({}));
  const [placementChosen, setPlacementChosen] = useState(false);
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

  const { config, choice, sections } = resolveBotCreationModel(draft, reports, placementChosen);
  let issue = "";

  if (catalog.error) issue = "Could not load models. Check the connection and retry.";
  else if (!loaded || catalog.initialLoading) issue = "Checking available models…";
  else if (!reports.length) issue = "Connect a worker in Settings → Workers.";
  else if (draft.workerId && !reports.some((report) => report.workerId === draft.workerId))
    issue = "This worker is offline. Choose another in More options.";
  else if (!choice && (draft.model || placementChosen)) issue = "Choose an available worker and model in More options.";
  else if (!choice) issue = "Set up Claude, Codex, or Grok in Settings → Providers.";
  else if (
    (config.effort && !choice.efforts.includes(config.effort)) ||
    (config.serviceTier && config.serviceTier !== "default" && !choice.serviceTiers.includes(config.serviceTier))
  )
    issue = "Choose this model’s current settings in More options.";

  return {
    config,
    sections,
    homeWorkers,
    issue,
    choosePlacement: () => setPlacementChosen(true),
    reload: catalog.error ? catalog.reload : undefined,
  };
}
