import type { ResearchRun } from "@canopy/domain/autoresearch";

export function baselineLabel({ config }: ResearchRun) {
  if (config.scenarioPath) return "Scenario baseline";

  if (config.fromIndex === undefined) return "Default settings";

  return config.fromIndex ? "From round " + config.fromIndex : "From the original baseline";
}
