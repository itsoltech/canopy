import type { ResearchConfig, ResearchPlanReply } from "@canopy/domain/autoresearch";
import { goal, requirement, score } from "@canopy/ui/autoresearch";
import { planFields, planValues } from "@canopy/ui/autoresearch-plans";

export interface Turn {
  id: string;
  draft: ResearchConfig;
  reply: ResearchPlanReply;
}

export interface Message {
  from: "You" | "Agent";
  text: string;
}

interface PlanningDraft {
  scope: string;
  clone: string | null;
  trial: string | null;
  inputs: string | null;
  config: ResearchConfig;
  revision: string;
  turn: Turn;
  messages: readonly Message[];
  input: string;
}

// A trip to the thread can be necessary to answer an approval. Keep just this
// draft in the renderer, never a validation, permission, or saved browser state.
let returning: PlanningDraft | undefined;

export function rememberPlan(value: PlanningDraft) {
  returning = value;
}

export function hasPlan(scope: string, run: string) {
  if (run || returning?.scope !== scope) returning = undefined;

  return !!returning;
}

export function takePlan(scope: string, clone: string | null, trial: string | null, inputs: string | null) {
  const saved = returning;
  returning = undefined;

  if (!saved || saved.scope !== scope) return;

  if (clone !== null && (saved.clone !== clone || saved.trial !== trial || saved.inputs !== inputs)) return;

  return saved;
}

export function proposalChanges(before: ResearchConfig, after: ResearchConfig) {
  const changes: { name: string; value: string }[] = [];

  function add(name: string, previous: string | undefined, next: string | undefined) {
    if (next !== previous) changes.push({ name, value: next || "None" });
  }

  add("Research question", before.question, after.question);
  add("Research strategy", before.strategy, after.strategy);
  add("Rounds", score(before.rounds), score(after.rounds));
  add("Time limit (min)", score(before.maxMinutes), score(after.maxMinutes));
  add("Model budget (USD)", score(before.budgetUsd), score(after.budgetUsd));

  if (!!before.autoAgents !== !!after.autoAgents)
    changes.push({ name: "Choose agents automatically", value: after.autoAgents ? "Yes" : "No" });

  if (before.stopOnExhaustion !== after.stopOnExhaustion)
    changes.push({ name: "Stop when out of hypotheses", value: after.stopOnExhaustion ? "Yes" : "No" });

  if (after.mode === "measure") {
    add("Goal", goal(before), goal(after));
    add("Target", score(before.target), score(after.target));
    add("Rounds without improvement", score(before.patience), score(after.patience));
    add("Required metric", requirement(before), requirement(after));
  }

  const old = planValues(before);
  const next = planValues(after);

  for (const { key, label } of planFields) add(label, old[key], next[key]);

  return changes;
}

export function previewSettings(config: ResearchConfig, revision: string) {
  if (config.scenarioPath)
    return [
      { name: "Scenario file", value: config.scenarioPath },
      { name: "Goal", value: goal(config) },
      { name: "Rounds", value: config.rounds ? config.rounds.toLocaleString() : "Set by the scenario" },
    ];

  const items = [
    ...(config.assignments?.length ? [] : [{ name: "Model", value: config.model }]),
    { name: "Rounds", value: config.rounds ? config.rounds.toLocaleString() : "No limit" },
    { name: "Model budget", value: config.budgetUsd ? score(config.budgetUsd) + " USD" : "No limit" },
  ];

  if (config.maxMinutes) items.push({ name: "Time limit", value: score(config.maxMinutes) + " min" });

  if (config.stopOnExhaustion) items.push({ name: "Stop when out of hypotheses", value: "Yes" });

  if (config.strategy && config.strategy !== "auto") items.push({ name: "Strategy", value: config.strategy });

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

  const values = planValues(config);

  for (const { key, label } of planFields) {
    if (config.assignments?.length && key === "effort") continue;
    const value = values[key];

    if (value) items.push({ name: label, value });
  }

  return items;
}
