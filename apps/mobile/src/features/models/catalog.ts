import { useEffect, useSyncExternalStore } from "react";
import { create } from "@bufbuild/protobuf";
import { Provider, ModelInfoSchema, type ModelInfo, type ProfileModels, type ui } from "@canopy/contracts";
import { providerKeys } from "@canopy/ui/providers";
import { effortDisplayName, modelDisplayName } from "@canopy/domain/model-name";
import { harnessName } from "@canopy/domain/provider-instances";
import { useSession } from "../../state/session";
import { useOverview } from "../../state/overview";

/** One model as offered by a specific provider instance on the worker. */
export interface ModelChoice {
  /** `provider:profileId:model`. */
  key: string;
  provider: Provider;
  /** Form value of the instance ("" = the worker's native login). */
  profileId: string;
  model: string;
  name: string;
  efforts: string[];
  defaultEffort: string;
  serviceTiers: string[];
  serviceTierOptions: ModelInfo["serviceTiers"];
  isDefault: boolean;
  aliases: string[];
  resolvedModel: string;
  favorite: boolean;
}

export interface ModelSection {
  /** `provider:profileId`. */
  key: string;
  title: string;
  profileName: string;
  agentId?: string;
  provider: Provider;
  profileId: string;
  choices: ModelChoice[];
}

const providers: Provider[] = providerKeys.map((key) => Provider[key]);

export const providerName = (provider: Provider) => (providers.includes(provider) ? harnessName(provider) : "Agent");

export const effortLabel = (id: string) => effortDisplayName(id) || "Default";

const instanceLabel = (instance: ui.WorkerInstance) =>
  instance.label || (instance.id === "native" ? "Device login" : instance.id);

export const profileValue = (id: string) => (id === "native" ? "" : id);

function choice(provider: Provider, profileId: string, m: ModelInfo, favorites: string[]): ModelChoice {
  return {
    key: `${provider}:${profileId}:${m.id}`,
    provider,
    profileId,
    model: m.id,
    name: m.displayName || m.id,
    efforts: m.efforts,
    defaultEffort: m.defaultEffort,
    serviceTiers: m.serviceTiers.map((tier) => tier.id),
    serviceTierOptions: m.serviceTiers,
    isDefault: m.isDefault,
    aliases: m.aliases,
    resolvedModel: m.resolvedModel,
    favorite: favorites.includes(m.id) || m.aliases.some((alias) => favorites.includes(alias)),
  };
}

/** An available instance may let its harness choose a model before it reports a catalog. */
export function defaultModel(section: ModelSection, model: string): ModelChoice {
  return choice(
    section.provider,
    section.profileId,
    create(ModelInfoSchema, { id: model, displayName: modelDisplayName(model), isDefault: true }),
    [],
  );
}

/** `only`: include the thread's current instance even if it was subsequently turned off. */
export function modelSections(
  worker: ui.Worker | undefined,
  catalog: ProfileModels[],
  only?: { provider: Provider; profileId: string },
  showProfile = false,
): ModelSection[] {
  function listed(provider: Provider, profileId: string) {
    const profile = catalog.find((p) => p.provider === provider && profileValue(p.profileId) === profileId);
    const instance = worker?.providerInstances.find((i) => i.harness === provider && profileValue(i.id) === profileId);

    if (provider === Provider.ACP && instance?.enabled && instance.available && !profile?.models.length) {
      return [
        choice(
          provider,
          profileId,
          create(ModelInfoSchema, { displayName: modelDisplayName(""), isDefault: true }),
          [],
        ),
      ];
    }

    return (
      profile?.models.filter((m) => !m.hidden).map((m) => choice(provider, profileId, m, instance?.favorites ?? [])) ??
      []
    );
  }

  if (only) {
    const own = worker?.providerInstances.find(
      (i) => i.harness === only.provider && profileValue(i.id) === only.profileId,
    );

    return [
      {
        key: `${only.provider}:${only.profileId}`,
        title:
          own && (only.profileId || showProfile)
            ? `${providerName(only.provider)} · ${instanceLabel(own)}`
            : providerName(only.provider),
        agentId: own?.agentId ?? "",
        profileName: own ? instanceLabel(own) : only.profileId || "Device login",
        ...only,
        choices: listed(only.provider, only.profileId),
      },
    ];
  }

  return providers.flatMap((provider) => {
    const instances = worker?.providerInstances.filter((i) => i.harness === provider && i.enabled && i.available) ?? [];

    return instances.map((instance) => ({
      key: `${provider}:${profileValue(instance.id)}`,
      title:
        provider === Provider.ACP || showProfile || instances.length > 1
          ? `${providerName(provider)} · ${instanceLabel(instance)}`
          : providerName(provider),
      provider,
      profileId: profileValue(instance.id),
      profileName: instanceLabel(instance),
      agentId: instance.agentId,
      choices: listed(provider, profileValue(instance.id)),
    }));
  });
}

/** The choice a stored model id names ("" = the instance's default model), matching aliases too. */
export function findChoice(section: ModelSection | undefined, model: string) {
  const choices = section?.choices ?? [];

  if (!model) return choices.find((c) => c.isDefault) ?? choices[0];

  return choices.find((c) => c.model === model || c.resolvedModel === model || c.aliases.includes(model));
}

/**
 * The worker's model catalog: read once per pairing (or taken from the preload), then kept current by the
 * stream's `models` updates. Selecting the worker again or reopening a composer reads nothing.
 */
export function useModelCatalog(workerId: string | undefined) {
  const { client, modelCatalog } = useSession();
  const online = useOverview().workers.find((worker) => worker.id === workerId)?.online;
  const catalog = useSyncExternalStore(modelCatalog.subscribe, () => modelCatalog.peek(workerId));
  useEffect(() => {
    if (!client || !workerId || !online) return;
    void modelCatalog.load(workerId).catch(() => undefined);

    return modelCatalog.watch(workerId);
  }, [client, modelCatalog, workerId, online]);

  return catalog;
}
