import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { score } from "@canopy/ui/autoresearch";
import type { ResearchIndex } from "@canopy/ui/autoresearch-explorer";

export interface Selection {
  run: ResearchRun;
  index: ResearchIndex;
  current: ResearchTrial;
  metric: string;
  onSelect: (id: number) => void;
}

export function sourceLabel(trial: ResearchTrial) {
  const count = trial.sourceCount ?? trial.sources.length;

  return `${count.toLocaleString()} ${count === 1 ? "source" : "sources"}`;
}

export function trialTitle({ config }: ResearchRun, trial: ResearchTrial) {
  if (trial.index || config.mode === "sources") return trial.hypothesis;

  if (config.fromIndex !== undefined)
    return config.fromIndex ? "From round " + config.fromIndex.toLocaleString() : "Original baseline";

  if (config.scenarioPath) return trial.hypothesis || "Scenario baseline";

  return "Default settings";
}

export function reading(trial: ResearchTrial | undefined, metric: string) {
  const value = trial?.metrics[metric];

  return Number.isFinite(value) ? value : undefined;
}

export function resultLabel(run: ResearchRun, trial: ResearchTrial) {
  if (run.config.mode === "sources") return sourceLabel(trial);

  return `${run.config.metric} · ${score(reading(trial, run.config.metric))}`;
}
