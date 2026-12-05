import type { bots } from "@canopy/contracts";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import type { ModelChoice, ModelSection } from "../models/catalog";

/** Automatic placement can pick any available local worker offering the provider instance. */
function botCreationSections(reports: ModelSection[][]) {
  const byInstance = new Map<string, ModelSection[]>();

  for (const sections of reports) {
    for (const section of sections) {
      if (!supportsIsolatedRuns(section.provider)) continue;
      const group = byInstance.get(section.key) ?? [];
      group.push(section);
      byInstance.set(section.key, group);
    }
  }

  return [...byInstance.values()].flatMap(([first, ...others]) => {
    if (!first) return [];

    const choices = first.choices.flatMap((choice) => {
      if (!choice.model) return [];

      const copies = others.flatMap((section) => {
        const match = section.choices.find((candidate) => candidate.key === choice.key);

        return match ? [match] : [];
      });

      if (copies.length !== others.length) return [];
      const efforts = choice.efforts.filter((effort) => copies.every((copy) => copy.efforts.includes(effort)));

      const serviceTiers = choice.serviceTiers.filter((tier) =>
        copies.every((copy) => copy.serviceTiers.includes(tier)),
      );

      return [
        {
          ...choice,
          efforts,
          defaultEffort: efforts.includes(choice.defaultEffort) ? choice.defaultEffort : "",
          serviceTiers,
          serviceTierOptions: choice.serviceTierOptions.filter((tier) => serviceTiers.includes(tier.id)),
        },
      ];
    });

    return choices.length ? [{ ...first, choices }] : [];
  });
}

function botCreationChoice(config: bots.BotConfiguration, sections: ModelSection[]) {
  const choices = sections.flatMap((section) => section.choices);

  if (!config.model) return choices.find((choice) => choice.isDefault) ?? choices[0];

  return choices.find(
    (choice) =>
      choice.model === config.model &&
      choice.provider === config.provider &&
      (choice.profileId || "native") === config.providerInstance,
  );
}

export function selectBotModel(config: bots.BotConfiguration, choice: ModelChoice) {
  return {
    ...config,
    provider: choice.provider,
    providerInstance: choice.profileId || "native",
    model: choice.model,
    effort: choice.defaultEffort,
    serviceTier:
      choice.provider === config.provider &&
      (choice.profileId || "native") === config.providerInstance &&
      (config.serviceTier === "default" || choice.serviceTiers.includes(config.serviceTier))
        ? config.serviceTier
        : "",
  };
}

/** Use a shared model with Automatic when possible. A worker-specific catalog requires a worker binding. */
export function resolveBotCreationModel(
  draft: bots.BotConfiguration,
  reports: { workerId: string; sections: ModelSection[] }[],
  placementChosen: boolean,
) {
  const candidates = reports.filter((report) => !draft.workerId || draft.workerId === report.workerId);
  let sections = botCreationSections(candidates.map((report) => report.sections));
  let choice = botCreationChoice(draft, sections);
  let workerId = draft.workerId;

  if (!choice && !draft.model && !workerId && !placementChosen) {
    for (const candidate of [...candidates].sort((a, b) => a.workerId.localeCompare(b.workerId))) {
      sections = botCreationSections([candidate.sections]);
      choice = botCreationChoice(draft, sections);

      if (choice) {
        workerId = candidate.workerId;
        break;
      }
    }
  }

  const config = choice && !draft.model ? selectBotModel({ ...draft, workerId }, choice) : draft;

  return { sections, choice, config };
}
