import { documentTarget, researchTextLimit } from "@canopy/domain/autoresearch";
import { itemTargetLabel, removeItemTarget, setItemTarget } from "@canopy/ui/autoresearch-plans";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { AutoGrowingField } from "../../../ui/AutoGrowingField";
import { Button, Field, Notice, Sheet } from "../../../ui/components";
import { styles, useColors, useTypography, weightedFont } from "../../../ui/theme";
import { RunField, type Controls } from "./RunField";

const examples = {
  sources: "What do you want to find out? Describe the result you need.",
  measure: "Which index reduces query time without changing the results?",
  scenario: "What should this scenario test? Describe the result you expect.",
};

type Target = ReturnType<typeof documentTarget>;

function ItemTarget({
  target,
  instructions,
  save,
  busy,
}: {
  target: Target;
  instructions: string;
  save: (text: string) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState("");
  const [percent, setPercent] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const check = open && submitted && setItemTarget(instructions, count, percent);
  const error = check && "error" in check ? check : undefined;

  function show() {
    setCount(target ? String(target.count) : "");
    setPercent(target?.percent ? String(target.percent) : "");
    setSubmitted(false);
    setOpen(true);
  }

  function apply(next: string) {
    save(next);
    setOpen(false);
  }

  function submit() {
    const next = setItemTarget(instructions, count, percent);

    if ("error" in next) setSubmitted(true);
    else apply(next.instructions);
  }

  return (
    <>
      <Button
        title={target ? "Edit item target" : "Set item target"}
        disabled={busy}
        size="sm"
        variant="text"
        onPress={show}
      />
      <Sheet title={target ? "Edit item target" : "Set item target"} visible={open} onClose={() => setOpen(false)}>
        <Notice>Use a target for collections such as catalogs or guides. Reviewers check each unique item.</Notice>
        <View style={layout.note}>
          <Field
            label="Minimum unique items"
            keyboardType="number-pad"
            value={count}
            placeholder="100"
            onChangeText={setCount}
          />
          {error?.field === "items" && <Notice error>{error.error}</Notice>}
        </View>
        <View style={layout.note}>
          <Field
            label="Minimum pass rate (%)"
            keyboardType="number-pad"
            value={percent}
            placeholder="Optional"
            onChangeText={setPercent}
          />
          {error?.field === "passRate" ? (
            <Notice error>{error.error}</Notice>
          ) : (
            <Notice>Enter 1 to 100 for the percentage of items that must pass review.</Notice>
          )}
        </View>
        {error?.field === "instructions" && <Notice error>{error.error}</Notice>}
        <Button title={target ? "Save target" : "Set item target"} variant="primary" disabled={busy} onPress={submit} />
        {target && (
          <Button title="Remove target" disabled={busy} onPress={() => apply(removeItemTarget(instructions))} />
        )}
      </Sheet>
    </>
  );
}

export function Question({ draft, change, busy }: Controls) {
  const c = useColors();
  const type = useTypography();
  const instructions = draft.advanced.instructions ?? "";
  const target = documentTarget({ mode: draft.mode, instructions });

  return (
    <RunField field="question">
      <View style={[styles.row, layout.heading]}>
        <Text style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
          Research question
        </Text>
        {draft.mode === "sources" && (
          <ItemTarget
            target={target}
            instructions={instructions}
            busy={busy}
            save={(value) => change({ advanced: { ...draft.advanced, instructions: value } })}
          />
        )}
      </View>
      <AutoGrowingField
        label="Research question"
        hideLabel
        placeholder={examples[draft.mode]}
        maxLength={researchTextLimit}
        editable={!busy}
        returnKeyType="default"
        submitBehavior="newline"
        value={draft.question}
        onChangeText={(question) => change({ question })}
      />
      {target && <Notice>{itemTargetLabel(target)}</Notice>}
    </RunField>
  );
}

export function Instructions({ draft, change, busy }: Controls) {
  return (
    <AutoGrowingField
      label="Research instructions"
      placeholder="Describe constraints, priorities and what counts as evidence."
      editable={!busy}
      returnKeyType="default"
      submitBehavior="newline"
      value={draft.advanced.instructions ?? ""}
      onChangeText={(instructions) => change({ advanced: { ...draft.advanced, instructions } })}
    />
  );
}

const layout = StyleSheet.create({
  heading: { flexWrap: "wrap", gap: 8, justifyContent: "space-between" },
  note: { gap: 6 },
});
