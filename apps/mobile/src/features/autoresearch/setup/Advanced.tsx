import { researchStrategies } from "@canopy/domain/autoresearch";
import { planFields } from "@canopy/ui/autoresearch-plans";
import { View } from "react-native";
import { Checkbox } from "../../../ui/Checkbox";
import { AutoGrowingField } from "../../../ui/AutoGrowingField";
import { Field, Notice } from "../../../ui/components";
import { ChoiceField } from "../../automations/fields/ChoiceField";
import { RunField, SetupGroup, type Controls } from "./RunField";

const descriptions = {
  auto: "Let the agent choose each round.",
  explore: "Try a new approach.",
  exploit: "Build on the best eligible result.",
  backtrack: "Try a different path from an earlier round.",
  replicate: "Repeat an earlier trial.",
  falsify: "Look for evidence against a claim.",
  optimize: "Refine one parameter at a time.",
  ablate: "Remove one component to measure its effect.",
  merge: "Combine findings from two branches.",
  ensemble: "Weigh results from multiple approaches.",
};

const strategies = researchStrategies.map((value) => ({
  value,
  label: value === "auto" ? "Automatic" : value.charAt(0).toUpperCase() + value.slice(1),
  description: descriptions[value],
}));

function PlanInput({ field, controls }: { field: (typeof planFields)[number]; controls: Controls }) {
  const { draft, change, busy } = controls;
  const { key, label, hint, multiline } = field;
  const Input = multiline ? AutoGrowingField : Field;

  return (
    <View style={{ gap: 6 }}>
      <Input
        label={label}
        autoCorrect={false}
        autoCapitalize="none"
        editable={!busy}
        {...(multiline && ({ returnKeyType: "default", submitBehavior: "newline" } as const))}
        value={draft.advanced[key] ?? ""}
        onChangeText={(value) => change({ advanced: { ...draft.advanced, [key]: value } })}
      />
      {!!hint && <Notice>{hint}</Notice>}
    </View>
  );
}

export function Advanced(controls: Controls) {
  const { draft, change, busy } = controls;
  const measured = draft.mode === "measure";

  const fields = planFields.filter(({ key, measureOnly }) => {
    if (key === "instructions") return false;

    if (key === "reviewerModel" || key === "reviewerEffort") return !measured && !draft.fleet.autoAgents;

    if (key === "implementerModel" || key === "implementerEffort")
      return measured && draft.directed && !draft.fleet.autoAgents;

    return measured || !measureOnly;
  });

  const roles = fields.filter((field) => field.group === "Agent roles");
  const groups = Array.from(new Set(fields.map((field) => field.group))).filter((group) => group !== "Agent roles");

  return (
    <RunField field="advanced">
      <SetupGroup
        title="Search strategy and agents"
        detail={[
          strategies.find(({ value }) => value === (draft.strategy ?? "auto"))?.label,
          ...roles.filter((field) => draft.advanced[field.key]?.trim()).map((field) => field.label),
        ].join(" · ")}
        fields={["advanced"]}
      >
        <ChoiceField<(typeof researchStrategies)[number]>
          label="Search strategy"
          options={strategies}
          value={draft.strategy ?? "auto"}
          onChange={(strategy) => change({ strategy })}
        />
        {measured && (
          <Checkbox
            checked={draft.fleet.autoAgents || !!draft.directed}
            label="Use a separate implementer"
            description="A second agent prepares each experiment from the research agent’s proposal."
            disabled={busy || draft.fleet.autoAgents}
            onChange={(directed) => change({ directed })}
          />
        )}
        <Checkbox
          checked={draft.fleet.autoAgents}
          label={measured ? "Choose the implementer automatically" : "Choose the reviewer automatically"}
          description="Keep the selected researcher. Review both models before starting."
          disabled={busy}
          onChange={(autoAgents) => change({ fleet: { ...draft.fleet, autoAgents } })}
        />
        {roles.map((field) => (
          <PlanInput key={field.key} field={field} controls={controls} />
        ))}
      </SetupGroup>
      <View>
        {groups.map((group) => {
          const items = fields.filter((field) => field.group === group);
          const changed = items.filter((field) => draft.advanced[field.key]?.trim());

          return (
            <SetupGroup
              fields={changed.length ? ["advanced"] : []}
              key={group}
              title={group}
              detail={(changed.length ? changed : items).map((field) => field.label).join(" · ")}
            >
              {items.map((field) => (
                <PlanInput key={field.key} field={field} controls={controls} />
              ))}
            </SetupGroup>
          );
        })}
      </View>
    </RunField>
  );
}
