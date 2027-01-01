import { documentTarget, type ResearchConfig } from "@canopy/domain/autoresearch";
import { goal, requirement, score } from "@canopy/ui/autoresearch";
import { displayInstructions, itemTargetLabel, planFields, planValues } from "@canopy/ui/autoresearch-plans";
import { Text, View } from "react-native";
import { useColors, useTypography } from "../../../ui/theme";

export function setupValues(config: ResearchConfig) {
  const values = planValues(config);
  const measured = config.mode === "measure";
  const terms = new Map<string, string>([["Research question", config.question]]);
  const target = documentTarget(config);

  if (target) terms.set("Item target", itemTargetLabel(target));

  if (config.metric) terms.set("Goal", goal(config));
  else if (measured && !config.scenarioPath)
    terms.set("Goal", config.direction === "max" ? "Higher is better" : "Lower is better");

  if (config.scenarioPath) {
    terms.set("Scenario file", config.scenarioPath);

    if (config.rounds) terms.set("Maximum rounds", config.rounds.toLocaleString());

    return terms;
  }

  terms.set("Maximum rounds", config.rounds ? config.rounds.toLocaleString() : "No round limit");
  terms.set("Time limit", config.maxMinutes ? score(config.maxMinutes) + " min" : "No limit");
  terms.set("Model budget", config.budgetUsd ? score(config.budgetUsd) + " USD" : "No limit");

  if (config.autoAgents) terms.set(measured ? "Implementer model selection" : "Reviewer model selection", "Automatic");

  if (config.stopOnExhaustion) terms.set("Stop when out of hypotheses", "Yes");
  terms.set("Search strategy", !config.strategy || config.strategy === "auto" ? "Automatic" : config.strategy);

  if (measured) {
    if (config.directed) terms.set("Separate implementer", "Yes");

    if (config.evaluator) terms.set("Evaluator", config.evaluator);

    if (config.guardMetric) terms.set("Required metric", requirement(config));

    if (config.target !== undefined) terms.set("Target", score(config.target));

    if (config.patience) terms.set("Rounds without improvement", config.patience.toLocaleString());
    terms.set("Random seed", config.seed.toLocaleString());
    terms.set("Time limit per evaluator call", config.timeoutSeconds.toLocaleString() + " s");

    if (config.shareCache) terms.set("Cache", config.cacheFromRunId ? "Reuse a saved cache" : "Start empty");
  }

  for (const { label, key } of planFields) {
    const value = key === "instructions" ? displayInstructions(config) : values[key];

    if (config.assignments?.length && key === "effort") continue;

    if (value) terms.set(label, value);
  }

  return terms;
}

export function proposalChanges(before: ResearchConfig, after: ResearchConfig) {
  const changes = setupValues(after);

  if (before.autoAgents && !after.autoAgents)
    changes.set(after.mode === "measure" ? "Implementer model selection" : "Reviewer model selection", "Manual");

  if (before.stopOnExhaustion && !after.stopOnExhaustion) changes.set("Stop when out of hypotheses", "No");

  for (const [label, value] of setupValues(before)) {
    // A changed or removed item target gets its own warning.
    if (label === "Item target" || changes.get(label) === value) changes.delete(label);
    else if (!changes.has(label)) changes.set(label, "None");
  }

  return changes;
}

export function SetupValues({ values }: { values: ReadonlyMap<string, string> }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={{ gap: 10 }}>
      {Array.from(values, ([name, value]) => (
        <View key={name}>
          <Text style={[type.small, { color: c.muted }]}>{name}</Text>
          <Text selectable style={[type.body, { color: c.text }]}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}
