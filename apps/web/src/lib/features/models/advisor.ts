import { create } from "@bufbuild/protobuf";
import { supportsAdvisor } from "@canopy/domain/harnesses";
import { AdvisorConfigSchema, AdvisorTrigger, Provider, type AdvisorConfig, type ui } from "@canopy/contracts";
import type { AdvisorConsultationKind } from "@canopy/ui/advisor";
import {
  instanceLabel,
  instanceOf,
  profileIdValue,
  providerKeyOf,
  type ProviderKey,
} from "#lib/features/threads/providers.ts";
import { findOption, modelDisplayName, modelOption, type ModelOption } from "./catalog.ts";

/**
 * The thread's advisor: a second model the main agent can ask, and that can review ready plans and diffs on its
 * own (`automaticReview`). An advisor needs a concrete model id: an empty model means off. Absent on a request or a
 * default = inherit (or untouched); present with an empty model = explicitly off.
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

  for (const list of lists)
    for (const option of advisorOptions(list)) if (!seen.has(option.key)) seen.set(option.key, option);

  return [...seen.values()];
}

export const advisorOn = (config: AdvisorConfig | undefined): config is AdvisorConfig => !!config?.model;

export function advisorConfig(option: ModelOption | undefined, automaticReview: boolean): AdvisorConfig {
  return create(AdvisorConfigSchema, {
    provider: option ? Provider[option.provider] : Provider.UNSPECIFIED,
    providerProfileId: option?.profileId ?? "",
    model: option?.model ?? "",
    automaticReview: !!option && automaticReview,
  });
}

/** Explicitly off. */
export const advisorOff = (): AdvisorConfig => advisorConfig(undefined, false);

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
      a.automaticReview === b.automaticReview));

export function consultationKind(trigger: AdvisorTrigger): AdvisorConsultationKind {
  return trigger === AdvisorTrigger.PLAN_REVIEW
    ? "plan"
    : trigger === AdvisorTrigger.DIFF_REVIEW
      ? "diff"
      : "requested";
}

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
