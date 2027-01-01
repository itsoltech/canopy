import { documentTarget, type ResearchConfig } from "@canopy/domain/autoresearch";
import { goal, requirement, score, type ResearchSetting } from "@canopy/ui/autoresearch";
import { displayInstructions, itemTargetLabel, planFields, planValues } from "@canopy/ui/autoresearch-plans";

export type SetupValue = ResearchSetting & { original?: string };

function showStrategy(strategy: ResearchConfig["strategy"]) {
  if (!strategy || strategy === "auto") return "Automatic";

  return strategy.charAt(0).toUpperCase() + strategy.slice(1);
}

function appendPlanFields(items: SetupValue[], config: ResearchConfig, previous?: ResearchConfig) {
  const values = planValues(config);
  const old = planValues(previous);
  values.instructions = displayInstructions(config);

  if (previous) old.instructions = displayInstructions(previous);

  for (const { key, label } of planFields) {
    if (!previous && config.assignments?.length && key === "effort") continue;
    const value = values[key];

    if (previous ? old[key] === value : !value) continue;

    if (key === "instructions" && value && config.instructions && value !== config.instructions) {
      items.push({ name: label, value, original: config.instructions });
    } else items.push({ name: label, value: value || "Removed" });
  }
}

export function proposalChanges(before: ResearchConfig, after: ResearchConfig) {
  const changes: SetupValue[] = [];

  function add(name: string, previous: string | undefined, next: string | undefined) {
    if (next !== previous) changes.push({ name, value: next || "None" });
  }

  function limit(name: string, previous: number | undefined, next: number | undefined) {
    if (previous === next) return;
    const format = (value: number | undefined) => (value ? score(value) : "No limit");
    changes.push({ name, value: format(previous) + " → " + format(next) });
  }

  add("Research question", before.question, after.question);
  const target = documentTarget(after);

  if (target && !documentTarget(before)) changes.push({ name: "Item target", value: itemTargetLabel(target) });
  add("Strategy", showStrategy(before.strategy), showStrategy(after.strategy));
  limit("Rounds", before.rounds, after.rounds);
  limit("Time limit (min)", before.maxMinutes, after.maxMinutes);
  limit("Model budget (USD)", before.budgetUsd, after.budgetUsd);

  if (!!before.autoAgents !== !!after.autoAgents)
    changes.push({ name: "Choose agents automatically", value: after.autoAgents ? "Yes" : "No" });

  if (before.stopOnExhaustion !== after.stopOnExhaustion)
    changes.push({ name: "Stop when out of hypotheses", value: after.stopOnExhaustion ? "Yes" : "No" });

  if (after.mode === "measure") {
    add("Goal", goal(before), goal(after));
    add("Target", score(before.target), score(after.target));
    limit("Rounds without improvement", before.patience, after.patience);
    add("Required metric", requirement(before), requirement(after));
  }

  appendPlanFields(changes, after, before);

  return changes;
}

export function previewSettings(config: ResearchConfig, revision: string) {
  if (config.scenarioPath)
    return [
      { name: "Scenario file", value: config.scenarioPath },
      { name: "Goal", value: goal(config) },
      { name: "Rounds", value: config.rounds ? config.rounds.toLocaleString() : "Set by the scenario" },
    ];

  const target = documentTarget(config);

  const items: SetupValue[] = [
    ...(target ? [{ name: "Item target", value: itemTargetLabel(target) }] : []),
    ...(config.assignments?.length ? [] : [{ name: "Model", value: config.model }]),
    { name: "Rounds", value: config.rounds ? config.rounds.toLocaleString() : "No limit" },
    { name: "Model budget", value: config.budgetUsd ? score(config.budgetUsd) + " USD" : "No limit" },
  ];

  if (config.maxMinutes) items.push({ name: "Time limit", value: score(config.maxMinutes) + " min" });

  if (config.stopOnExhaustion) items.push({ name: "Stop when out of hypotheses", value: "Yes" });

  if (config.strategy && config.strategy !== "auto")
    items.push({ name: "Strategy", value: showStrategy(config.strategy) });

  if (config.directed) items.push({ name: "Implementation", value: "Separate agent thread" });

  if (config.mode === "measure") {
    items.push(
      { name: "Goal", value: goal(config) },
      { name: "Commit", value: revision },
      { name: "Evaluator", value: config.evaluator },
      { name: "Random seed", value: String(config.seed) },
      { name: "Time limit per evaluator call", value: config.timeoutSeconds.toLocaleString() + " s" },
    );

    if (config.guardMetric) items.push({ name: "Required metric", value: requirement(config) });

    if (config.target !== undefined) items.push({ name: "Target", value: score(config.target) });

    if (config.patience) items.push({ name: "Rounds without improvement", value: config.patience.toLocaleString() });

    if (config.shareCache)
      items.push({ name: "Starting cache", value: config.cacheFromRunId ? "From a previous run" : "Empty" });
  }

  appendPlanFields(items, config);

  return items;
}
