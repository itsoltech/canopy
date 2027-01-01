import { documentTarget } from "@canopy/domain/autoresearch";
import { itemTargetLabel } from "@canopy/ui/autoresearch-plans";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Button, Notice, Segmented } from "../../../ui/components";
import { Swap } from "../../../ui/MotionViews";
import { styles, useColors, useTypography, weightedFont } from "../../../ui/theme";
import { selectWorkspace, type Issue, type RunDraft } from "./config";
import { Placement, type usePlacement } from "./Placement";
import { Instructions, Question } from "./Question";
import { RunField, RunInput, type Controls } from "./RunField";

const modes = {
  sources: "Check claims against published evidence.",
  measure: "Measure changes against a baseline with your evaluator.",
  scenario: "Use an existing scenario to set the experiments and limits.",
};

function Mode({ draft, change, busy, scratch, branchIssue }: Controls & { scratch: boolean; branchIssue?: Issue }) {
  const { mode, branch } = draft;
  const { width } = useWindowDimensions();

  if (branch) {
    const origin = branch.index ? `round ${branch.index.toLocaleString()}` : "the original baseline";
    const commit = branch.revision ? "commit " + branch.revision.slice(0, 10) : "the original commit";

    return (
      <RunField field="branch" warning={branchIssue?.message}>
        {!branchIssue && (
          <Notice>
            Canopy repeats {origin} on {commit}. This run starts without a cache.
          </Notice>
        )}
        <Button
          size="sm"
          reserveTouchTarget
          title="Use default baseline"
          variant="text"
          onPress={() => change({ branch: undefined })}
        />
      </RunField>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <Segmented<RunDraft["mode"]>
        wrap
        compact={width < 356}
        value={mode}
        onChange={(next) => {
          if (next === mode) return;
          change({
            mode: next,
            cacheFromRunId: "",
            ...(next !== "sources" && scratch && { projectId: "", ...selectWorkspace("") }),
          });
        }}
        options={[
          { value: "sources", label: "Web sources", disabled: busy },
          { value: "measure", label: "Experiment", disabled: busy },
          { value: "scenario", label: "Scenario file", disabled: busy },
        ]}
      />
      <Swap value={mode}>
        <Notice>{modes[mode]}</Notice>
      </Swap>
    </View>
  );
}

type Props = Controls & {
  target: ReturnType<typeof usePlacement>;
  branchIssue?: Issue;
  editing: boolean;
};

export function SetupBasics({ target, branchIssue, editing, ...controls }: Props) {
  const { draft } = controls;

  return (
    <>
      <Question {...controls} />
      {editing && draft.mode !== "scenario" && <Instructions {...controls} />}
      <Mode {...controls} scratch={target.scratch} branchIssue={branchIssue} />
      <Placement target={target} editing={editing} {...controls} />
      {draft.mode === "scenario" && (
        <RunInput
          controls={controls}
          field="scenarioPath"
          label="Scenario file"
          placeholder="experiments/scenario.json"
          maxLength={256}
        >
          <Notice>Enter the path from the workspace.</Notice>
        </RunInput>
      )}
    </>
  );
}

const methods = { sources: "Web sources", measure: "Experiment", scenario: "Scenario file" };

export function PlanningSummary({ draft, target, onEdit }: Pick<Props, "draft" | "target"> & { onEdit: () => void }) {
  const c = useColors();
  const type = useTypography();
  const items = documentTarget({ mode: draft.mode, instructions: draft.advanced.instructions });

  const where = [
    methods[draft.mode],
    target.project?.name,
    target.worker?.name,
    draft.agent?.custom ? draft.agent.model : draft.agent?.name,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={[layout.summary, { borderColor: c.line }]}>
      <View style={[styles.row, layout.heading]}>
        <Text
          accessibilityRole="header"
          style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}
        >
          Research question
        </Text>
        <Button size="sm" title="Edit setup" variant="text" onPress={onEdit} />
      </View>
      <Text numberOfLines={3} selectable style={[type.body, { color: c.text }]}>
        {draft.question}
      </Text>
      {items && <Notice>Item target · {itemTargetLabel(items)}</Notice>}
      <Text numberOfLines={2} style={[type.small, { color: c.muted }]}>
        {where}
      </Text>
    </View>
  );
}

const layout = StyleSheet.create({
  heading: { flexWrap: "wrap", gap: 8, justifyContent: "space-between" },
  summary: { gap: 8, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth },
});
