import { PermissionMode } from "@canopy/contracts";
import {
  bestMeasurement,
  meetsLimit,
  parseResearchParameters,
  researchPermission,
  type ResearchConfig,
  type ResearchRun,
  type ResearchSummary,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { formatBytes } from "@canopy/domain/format";
import { isString } from "@canopy/domain/json";
import { type Tone } from "@canopy/domain/status-look";
import { permissionWords } from "@canopy/domain/tools";

import { planFields, planValues } from "./autoresearch-fields.ts";

export * from "./autoresearch-activity.ts";

export const decision: Record<ResearchTrial["decision"], { label: string; tone: Tone }> = {
  baseline: { label: "Baseline", tone: "neutral" },
  qualified: { label: "Meets limit", tone: "emerald" },
  improved: { label: "Improved", tone: "emerald" },
  rejected: { label: "No new best", tone: "neutral" },
  guardrail: { label: "Outside limit", tone: "amber" },
  supported: { label: "Supported", tone: "emerald" },
  contradicted: { label: "Contradicted", tone: "rose" },
  uncertain: { label: "Uncertain", tone: "amber" },
  pending: { label: "Pending", tone: "sky" },
};

const stopReasons = new Map([
  ["time", "Time limit reached"],
  ["budget", "Model budget reached"],
  ["costUnknown", "Stopped because the model cost was unavailable"],
  ["target", "Metric target reached"],
  ["patience", "No recent improvement"],
  ["exhausted", "The researcher ran out of hypotheses"],
  ["rounds", "Round limit reached"],
]);

export function stopLabel(run: ResearchSummary) {
  return stopReasons.get(run.stopReason ?? "") ?? "";
}

export function roundLabel(run: ResearchSummary) {
  const limit = run.config.rounds;
  const count = run.round.toLocaleString();

  if (limit) return [count, limit.toLocaleString()].join("/") + (limit === 1 ? " round" : " rounds");

  return count + (run.round === 1 ? " round" : " rounds");
}

const numeric = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 17 });
const scientific = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 17, notation: "scientific" });

export function score(value: number | undefined) {
  if (value === undefined) return "—";

  return (value && (Math.abs(value) < 0.00001 || Math.abs(value) > 1e12) ? scientific : numeric).format(value);
}

export function requirement(config: ResearchConfig) {
  return `${config.guardMetric} ${config.guardDirection === "max" ? "≥" : "≤"} ${score(config.guardLimit)}`;
}

export function missedLimit(config: ResearchConfig, trial: ResearchTrial) {
  if (trial.decision === "pending" || trial.pruned || meetsLimit(config, trial.metrics)) return "";
  const limits = [...(config.guards ?? [])];

  if (config.guardMetric)
    limits.unshift({ metric: config.guardMetric, direction: config.guardDirection, limit: config.guardLimit });

  return limits
    .flatMap(({ metric, direction, limit }) => {
      const value = trial.metrics[metric];

      if (!Number.isFinite(value)) return [metric + " missing"];

      if (direction === "max" ? value! >= limit : value! <= limit) return [];

      return [metric + " " + score(value) + (direction === "max" ? " < " : " > ") + score(limit)];
    })
    .join(" · ");
}

export function comparison(baseline: number | undefined, result: number | undefined) {
  if (baseline === undefined || baseline <= 0 || result === undefined || result < 0 || baseline === result) return;
  const ratio = Math.abs(result - baseline) / baseline;

  if (!Number.isFinite(ratio)) return;
  const percent = ratio.toLocaleString(undefined, { style: "percent", maximumSignificantDigits: 3 });

  return result < baseline ? `${percent} lower than baseline` : `${percent} higher than baseline`;
}

export function goal(config: ResearchConfig) {
  return `${config.metric} · ${config.direction === "min" ? "Lower is better" : "Higher is better"}`;
}

export function parameters(trial: ResearchTrial) {
  try {
    if (!trial.candidateJson) return [];

    return Object.entries(parseResearchParameters(trial.candidateJson)).map(([name, value]) => ({
      name,
      // Preserve the difference between numbers or flags and a parameter containing those characters as text.
      value:
        isString(value) && (/^(true|false)$/.test(value) || Number.isFinite(Number(value)))
          ? `“${value}”`
          : String(value),
    }));
  } catch {
    return undefined;
  }
}

export interface ResearchSetting {
  name: string;
  value: string;
  /** Original instructions for rich display. Keep the one-line value for reports and plain-text clients. */
  markdown?: string;
}

export function runSettings(run: ResearchRun, project: string, model: string, started: string) {
  const { config } = run;

  const settings: ResearchSetting[] = [
    { name: "Started", value: started },
    { name: "Project", value: project },
    { name: "Worker", value: run.workerName },
    { name: "Agent and model", value: config.scenarioPath ? "" : model },
  ];

  if (config.scenarioPath) {
    settings.push({ name: "Scenario file", value: config.scenarioPath });

    return settings.filter((item) => item.value);
  }

  settings.push({ name: "Agent permissions", value: permissionWords(PermissionMode[researchPermission(config)]) });

  if (config.strategy)
    settings.push({ name: "Strategy", value: config.strategy === "auto" ? "Automatic" : config.strategy });

  if (config.directed) settings.push({ name: "Implementation", value: "Separate agent thread" });

  if (config.fromIndex !== undefined)
    settings.push({
      name: "Starting point",
      value: config.fromIndex ? "Round " + config.fromIndex : "Original baseline",
    });
  const values = planValues(config);

  for (const field of planFields) {
    const value = values[field.key];

    if (value)
      settings.push({
        name: field.label,
        value: value.split("\n").join(" · "),
        ...(field.key === "instructions" && { markdown: value }),
      });
  }

  if (config.maxMinutes) settings.push({ name: "Time limit", value: score(config.maxMinutes) + " min" });

  if (config.budgetUsd) settings.push({ name: "Model budget", value: "$" + score(config.budgetUsd) });

  if (config.target !== undefined)
    settings.push({
      name: "Target",
      value: config.metric + (config.direction === "min" ? " ≤ " : " ≥ ") + score(config.target),
    });

  if (config.patience) settings.push({ name: "Rounds without improvement", value: config.patience.toLocaleString() });

  if (config.stopOnExhaustion) settings.push({ name: "Stop when out of hypotheses", value: "Yes" });

  if (config.mode === "measure") {
    settings.push(
      { name: "Evaluator", value: config.evaluator },
      { name: "Commit", value: run.revision },
      { name: "Random seed", value: config.seed.toLocaleString() },
      { name: "Time limit per evaluator call", value: `${config.timeoutSeconds.toLocaleString()} s` },
    );

    if (config.shareCache) settings.push({ name: "Cache", value: formatBytes(run.cacheBytes) });
  }

  return settings.filter((item) => item.value);
}

export function originName(run: ResearchRun, index: number | undefined) {
  if (index === undefined) return "Origin unknown";

  if (index) return `Round ${index}`;

  return run.config.mode === "measure" ? "Baseline" : "Research question";
}

export function originLabel(run: ResearchRun, index: number | undefined) {
  if (index === undefined) return "Origin unknown";

  if (index === 0) return run.config.mode === "measure" ? "From baseline" : "From the question";

  return "From " + originName(run, index);
}

const roots = new WeakMap<ResearchRun["trials"], ResearchRun["trials"]>();
const parents = new WeakMap<ResearchRun["trials"], Map<number, ResearchTrial>>();
const leaders = new WeakMap<ResearchRun, ResearchTrial | null>();

function leaderOf(run: ResearchRun) {
  const cached = leaders.get(run);

  if (cached !== undefined) return cached;
  const leader = bestMeasurement(run) ?? null;
  leaders.set(run, leader);

  return leader;
}

export function records(run: ResearchRun): readonly ResearchTrial[] {
  if (run.config.mode === "measure") return run.trials;
  const cached = roots.get(run.trials);

  if (cached) return cached;

  // The question is the root of a source study. It isn't a measured or reviewed round.
  const question: ResearchTrial = {
    index: 0,
    hypothesis: run.config.question,
    analysis: "",
    sources: [],
    candidateJson: "",
    metrics: {},
    decision: "baseline",
    durationMs: 0,
    evidence: "",
  };

  const result = run.trials.some((t) => t.parentIndex === 0) ? [question, ...run.trials] : run.trials;
  roots.set(run.trials, result);

  return result;
}

export function parentOf(trials: readonly ResearchTrial[], trial: ResearchTrial) {
  const index = trial.parentIndex;

  if (index === undefined || index >= trial.index) return;

  let lookup = parents.get(trials);

  if (!lookup) {
    lookup = new Map(trials.map((t) => [t.index, t]));
    parents.set(trials, lookup);
  }

  return lookup.get(index);
}

export function pathTo(trials: readonly ResearchTrial[], trial: ResearchTrial) {
  const path = [trial];

  for (let parent = parentOf(trials, trial); parent; parent = parentOf(trials, parent)) path.push(parent);

  return path.reverse();
}

export function initialTrial(run: ResearchRun) {
  const latest = run.trials.at(-1);

  if (latest?.decision === "pending" || run.status === "running" || run.status === "paused") return latest;

  return bestMeasurement(run) ?? latest;
}

export function metricNames(run: ResearchRun) {
  return [...new Set([run.config.metric, ...run.trials.flatMap((trial) => Object.keys(trial.metrics))])].filter(
    Boolean,
  );
}

export function change(value: number | undefined, previous: number | undefined) {
  if (value === undefined || previous === undefined) return "";
  const delta = value - previous;

  if (!Number.isFinite(delta)) return "";

  if (!delta) return score(0);

  return delta.toLocaleString(undefined, {
    signDisplay: "exceptZero",
    maximumSignificantDigits: 5,
    notation: delta && (Math.abs(delta) < 0.0001 || Math.abs(delta) >= 1e6) ? "scientific" : "standard",
  });
}

export function outcome(run: ResearchRun, trial: ResearchTrial) {
  if (trial.index === 0 && run.config.mode === "sources") return { label: "Question", tone: "violet" } as const;

  if (trial.decision === "pending" && run.status !== "running" && run.status !== "paused")
    return { label: "Unfinished", tone: "neutral" } as const;

  if (trial.pruned) return { label: "Stopped at screening", tone: "amber" } as const;

  if (trial.index === 0 && missedLimit(run.config, trial)) return decision.guardrail;

  if (run.config.mode === "measure" && leaderOf(run)?.index === trial.index)
    return { label: "Best eligible", tone: "emerald" } as const;

  return decision[trial.decision];
}

export function parameterChanges(trial: ResearchTrial, parent: ResearchTrial | undefined) {
  const current = parameters(trial);
  const previous = parent && parameters(parent);

  if (!current || (parent && !previous)) return;
  const before = new Map(previous?.map(({ name, value }) => [name, value]));
  const after = new Map(current.map(({ name, value }) => [name, value]));

  return Array.from(new Set([...after.keys(), ...before.keys()]), (name) => ({
    name,
    previous: before.get(name),
    value: after.get(name),
    changed: before.get(name) !== after.get(name),
  }));
}

export function observed(run: ResearchRun) {
  const { metric, direction } = run.config;
  let best: ResearchTrial | undefined;

  for (const trial of run.trials) {
    if (trial.pruned) continue;
    const value = trial.metrics[metric];
    const current = best?.metrics[metric];

    if (value !== undefined && (current === undefined || (direction === "min" ? value < current : value > current)))
      best = trial;
  }

  return best;
}

export function reportFileName(run: ResearchRun) {
  return `canopy-research-${new Date(run.createdAt).toISOString().slice(0, 10)}.md`;
}
