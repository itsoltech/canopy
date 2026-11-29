import { create } from "@bufbuild/protobuf";
import { AdvisorConfigSchema, AdvisorTrigger, type AdvisorConfig } from "@canopy/contracts";
import { supportsAdvisor } from "@canopy/domain/harnesses";
import { modelDisplayName } from "@canopy/domain/model-name";
import type { AdvisorConsultationKind } from "@canopy/ui/advisor";
import { findChoice, profileValue, type ModelChoice, type ModelSection } from "../models/catalog";

/**
 * The thread's advisor (web: features/models/advisor.ts). An empty model is off; absent on a request or a default
 * means inherit (or untouched).
 */
export const advisorOn = (config: AdvisorConfig | undefined): config is AdvisorConfig => !!config?.model;

/** Sections an advisor can use: eligible providers, concrete models. */
export function advisorSections(sections: readonly ModelSection[]): ModelSection[] {
  return sections.flatMap((s) => {
    const choices = supportsAdvisor(s.provider) ? s.choices.filter((c) => c.model) : [];

    return choices.length ? [{ ...s, choices }] : [];
  });
}

export function advisorConfig(choice: ModelChoice | undefined, automaticReview: boolean): AdvisorConfig {
  return create(AdvisorConfigSchema, {
    provider: choice?.provider,
    providerProfileId: choice?.profileId ?? "",
    model: choice?.model ?? "",
    automaticReview: !!choice && automaticReview,
  });
}

/** The listed choice of a saved advisor, if any. */
export function advisorChoice(config: AdvisorConfig | undefined, sections: readonly ModelSection[]) {
  if (!advisorOn(config)) return undefined;

  const section = sections.find(
    (s) => s.provider === config.provider && s.profileId === profileValue(config.providerProfileId),
  );

  const found = findChoice(section, config.model);

  return found?.model ? found : undefined;
}

export const advisorName = (config: AdvisorConfig | undefined, choice?: ModelChoice) =>
  choice?.name ?? (advisorOn(config) ? modelDisplayName(config.model) : "");

export const consultationKind = (trigger: AdvisorTrigger): AdvisorConsultationKind =>
  trigger === AdvisorTrigger.PLAN_REVIEW ? "plan" : trigger === AdvisorTrigger.DIFF_REVIEW ? "diff" : "requested";

export const sameAdvisor = (a: AdvisorConfig | undefined, b: AdvisorConfig | undefined): boolean =>
  (a?.model ?? "") === (b?.model ?? "") &&
  (!a?.model ||
    (a.provider === b?.provider &&
      profileValue(a.providerProfileId) === profileValue(b.providerProfileId) &&
      a.automaticReview === b.automaticReview));

/** Advisor sections across workers, once per instance (defaults apply wherever a thread runs). */
export function mergedAdvisorSections(lists: Iterable<readonly ModelSection[]>): ModelSection[] {
  const seen = new Map<string, ModelSection>();

  for (const list of lists)
    for (const section of advisorSections(list)) if (!seen.has(section.key)) seen.set(section.key, section);

  return [...seen.values()];
}
