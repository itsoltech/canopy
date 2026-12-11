import { useState } from "react";
import { create } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { ui, type ProfileModels } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { CliProblem } from "./CliProblem";
import { useSettingsAction, workersFollowStream, type SettingsApi } from "./resource";

export const UNFILTERED_MODELS = "ListModels:unfiltered";

export function instanceCatalog(catalog: ui.WorkerModels, instance: ui.ProviderInstance) {
  return catalog.profiles.find((p) => p.provider === instance.harness && (p.profileId || "native") === instance.id);
}

function mergeCatalog(
  current: ui.ListModelsResponse | undefined,
  catalog: ui.WorkerModels,
  instance: ui.ProviderInstance,
  profile: ProfileModels,
) {
  const workers = current?.workers ?? [];
  const previous = workers.find((w) => w.workerId === catalog.workerId);

  if (!current || !previous) return create(ui.ListModelsResponseSchema, { workers: [...workers, catalog] });

  if (previous.configVersion > catalog.configVersion) return current;
  let updated = catalog;

  // Another instance on this worker may have finished refreshing after this snapshot was taken.
  if (previous.configVersion === catalog.configVersion) {
    const old = instanceCatalog(previous, instance);

    if (old?.listedAt && profile.listedAt && timestampMs(old.listedAt) > timestampMs(profile.listedAt)) return current;
    const profiles = old ? previous.profiles.map((p) => (p === old ? profile : p)) : [...previous.profiles, profile];
    updated = { ...catalog, profiles };
  }

  return create(ui.ListModelsResponseSchema, { workers: workers.map((w) => (w === previous ? updated : w)) });
}

function refreshScope(worker: ui.Worker | undefined, available: boolean) {
  if (worker && !worker.online) return "Bring this worker online to refresh its models.";

  if (!available) return "Turn on this instance for an online worker to refresh its models.";

  return worker
    ? `Refresh checks this instance on ${worker.name}.`
    : "Refresh checks each online worker where this instance is on.";
}

export function ProviderModelRefresh({
  instance,
  worker,
  workers,
}: {
  instance: ui.ProviderInstance;
  worker: ui.Worker | undefined;
  workers: readonly ui.Worker[];
}) {
  const { queries } = useSession();
  const action = useSettingsAction(workersFollowStream);
  const [detail, setDetail] = useState<string>();

  const targets = (worker ? [worker] : workers).filter(
    (w) => w.online && instance.workers.some((on) => on.workerId === w.id && on.enabled),
  );

  async function refreshWorker(api: SettingsApi, target: ui.Worker): Promise<string> {
    try {
      const { workers: refreshed } = await api.listModels(
        { workerId: target.id, provider: instance.harness, profileId: instance.id, refresh: true, unfiltered: true },
        { timeoutMs: 100_000 },
      );

      const catalog = refreshed.find((w) => w.workerId === target.id);
      const profile = catalog && instanceCatalog(catalog, instance);

      if (!catalog || !profile) return `${target.name} — The worker did not report this instance.`;
      queries.set<ui.ListModelsResponse>(UNFILTERED_MODELS, (current) =>
        mergeCatalog(current, catalog, instance, profile),
      );

      return profile.detail ? `${target.name} — ${profile.detail}` : "";
    } catch (cause) {
      return `${target.name} — ${cause instanceof Error ? cause.message : "The worker did not respond."}`;
    }
  }

  async function refresh() {
    const needsFullCatalog = !queries.snapshot(UNFILTERED_MODELS).loaded;
    const problems = await action.run((api) => Promise.all(targets.map((target) => refreshWorker(api, target))));

    if (!problems) return;

    if (needsFullCatalog) queries.invalidate(UNFILTERED_MODELS);
    setDetail(problems.filter(Boolean).join("\n"));
  }

  return (
    <>
      <Button
        title="Refresh models"
        size="sm"
        icon="arrow-path"
        busy={action.busy}
        disabled={!targets.length}
        onPress={() => void refresh()}
      />
      <Notice>{refreshScope(worker, targets.length > 0)}</Notice>
      {!action.busy && detail === "" && <Notice>Models refreshed</Notice>}
      {!action.busy && (
        <CliProblem
          message="Could not refresh all models. Check the provider and worker connections, then retry."
          detail={detail}
        />
      )}
    </>
  );
}
