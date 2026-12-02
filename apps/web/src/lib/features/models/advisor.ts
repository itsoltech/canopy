import { create } from "@bufbuild/protobuf";
import { supportsAdvisor } from "@canopy/domain/harnesses";
import { AdvisorConfigSchema, Provider, type AdvisorConfig, type ui } from "@canopy/contracts";
import {
  instanceLabel,
  instanceOf,
  profileIdValue,
  providerKeyOf,
  type ProviderKey,
} from "#lib/features/threads/providers.ts";
import { findOption, modelDisplayName, modelOption, type EffortLevel, type ModelOption } from "./catalog.ts";

/**
 * An advisor needs a concrete model id. An absent advisor inherits the default or leaves the setting untouched.
 * An advisor with an empty model is explicitly off.
 */

/** Providers whose models can advise (the worker runs the consultation through their harness). */
export const advisorProvider = (provider: ProviderKey): boolean => supportsAdvisor(Provider[provider]);

/** Options an advisor can use: eligible providers, a concrete model (not "the profile's default"). */
export function advisorOptions(options: readonly ModelOption[]): ModelOption[] {
  return options.filter((o) => advisorProvider(o.provider) && o.model);
}

/** Every advisor option across workers, once per instance and model (defaults that apply wherever a thread runs). */
export function mergedAdvisorOptions(lists: Iterable<readonly ModelOption[]>): ModelOption[] {
  const seen = new Map<string, ModelOption>();

  for (const list of lists) {
    for (const option of advisorOptions(list)) {
      const current = seen.get(option.key);

      if (!current || (current.origin !== "catalog" && option.origin === "catalog")) seen.set(option.key, option);
    }
  }

  return [...seen.values()];
}

export const advisorOn = (config: AdvisorConfig | undefined): config is AdvisorConfig => !!config?.model;

export const advisorEfforts = (option: ModelOption | undefined): readonly EffortLevel[] =>
  option?.origin === "catalog" ? option.efforts : [];

export function advisorConfig(option?: ModelOption, previous?: AdvisorConfig): AdvisorConfig {
  if (!option) return create(AdvisorConfigSchema);
  const provider = Provider[option.provider];

  const sameModel =
    advisorOn(previous) &&
    previous.provider === provider &&
    profileIdValue(previous.providerProfileId) === option.profileId &&
    findOption([option], option.provider, option.profileId, previous.model) !== undefined;

  const effort =
    sameModel && (option.origin !== "catalog" || advisorEfforts(option).some(({ id }) => id === previous.effort))
      ? previous.effort
      : "";

  return create(AdvisorConfigSchema, {
    provider,
    providerProfileId: option.profileId,
    model: option.model,
    effort,
    automaticReview: previous?.automaticReview,
    reviewFinalAnswer: previous?.reviewFinalAnswer,
  });
}

/** Explicitly off. */
export const advisorOff = (): AdvisorConfig => advisorConfig();

/** The option of a saved advisor, listed or not (a model the worker no longer lists keeps its name). */
export function advisorOptionOf(
  config: AdvisorConfig | undefined,
  options: readonly ModelOption[],
  worker?: ui.Worker | undefined,
  catalog?: ui.WorkerModels | undefined,
): ModelOption | undefined {
  if (!advisorOn(config)) return undefined;
  const provider = providerKeyOf(config.provider);

  if (!provider) return undefined;
  const profileId = profileIdValue(config.providerProfileId);
  const listed = findOption(options, provider, profileId, config.model);

  if (listed?.model) return listed;
  const instance = instanceOf(worker, provider, profileId);

  return modelOption(
    provider,
    profileId,
    instance ? instanceLabel(instance) : profileId || "Device login",
    config.model,
    catalog,
    "recent",
    instance,
  );
}

/** "Claude Opus 5.5": the listed option's name, else the model id's display name. */
export function advisorName(config: AdvisorConfig | undefined, option?: ModelOption): string {
  if (option) return option.name;

  return advisorOn(config) ? modelDisplayName(config.model) : "";
}

export const sameAdvisor = (a: AdvisorConfig | undefined, b: AdvisorConfig | undefined): boolean =>
  (a?.model ?? "") === (b?.model ?? "") &&
  (!a?.model ||
    (a.provider === b?.provider &&
      profileIdValue(a.providerProfileId) === profileIdValue(b.providerProfileId) &&
      (a.effort ?? "") === (b.effort ?? "") &&
      a.automaticReview === b.automaticReview &&
      a.reviewFinalAnswer === b.reviewFinalAnswer));

/**
 * Where a new thread will run, for your advisor's project scope: the workspace's home project (before linked
 * computers' records are grouped), else the chosen project; scratch threads count as "No project".
 */
export function advisorPlacement(
  project: Pick<ui.Project, "id" | "kind"> | undefined,
  workspace: Pick<ui.Workspace, "projectId" | "homeProjectId"> | undefined,
): { id: string; kind: string } | undefined {
  if (!project) return undefined;

  return { id: workspace ? workspace.homeProjectId || workspace.projectId : "", kind: project.kind };
}
