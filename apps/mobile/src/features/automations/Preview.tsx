import type { PreviewPath } from "./graph/geometry";
import { previewInputs, sample, threadTargets } from "@canopy/domain/automation-choices";
import { icons, names } from "@canopy/domain/automation-editor";
import { stepSummary } from "@canopy/client-state/discovery/workflow-schedule";
import {
  eventFields,
  expandTemplate,
  flowPath,
  isTrigger,
  type FlowEvent,
  type FlowGraph,
  type Trigger,
} from "@canopy/domain/automations";
import {
  evaluateScenario,
  inputLimit,
  normalizeEvent,
  scenarioInputs,
  type Scenario,
} from "@canopy/domain/automation-testing";
import { sameItems } from "@canopy/domain/same-items";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { Button, Field, Notice, Segmented } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { SettingsGroupHeader } from "../settings/SettingsGroup";
import { ImportSheet, SampleSheet } from "./PreviewSources";
import { ScenarioSheet, pathLabels } from "./ScenarioSheet";
import { WorkflowHint } from "./WorkflowHint";

interface Props {
  name: string;
  enabled: boolean;
  automationId?: string;
  flow: FlowGraph;
  trigger: Trigger;
  visible: boolean;
  formStyle: ViewStyle;
  onPath: (path: PreviewPath) => void;
}

type Selection = { scenario: Scenario; inputs: FlowEvent };

type Source = "Sample data" | "Imported JSON" | "Project data" | "Test data";

function useInputs(flow: FlowGraph, trigger: Trigger) {
  const example = useMemo(() => normalizeEvent(trigger, sample(trigger)), [trigger]);
  const [values, setValues] = useState(example);
  const [selection, select] = useState<Selection>();
  const [source, setSource] = useState<Source>("Sample data");
  const [expanded, expand] = useState(false);

  const scenario = selection?.scenario;
  const baseline = selection?.inputs ?? example;
  const dirty = eventFields.some((key) => baseline[key] !== values[key]) || (!scenario && source !== "Sample data");
  const result = useMemo(() => scenario && evaluateScenario(scenario, flow, trigger), [scenario, flow, trigger]);
  const status = dirty ? "Unsaved inputs" : result && pathLabels[result];
  const title = scenario ? "“" + scenario.name + "”" : source;

  function load(inputs: FlowEvent, origin: Source, item?: Scenario) {
    select(item ? { scenario: item, inputs } : undefined);
    setValues(inputs);
    setSource(origin);
  }

  function reset() {
    load(example, "Sample data");
  }

  return { values, setValues, scenario, dirty, title, status, expanded, expand, reset, load };
}

export function Preview({ visible, formStyle, flow, trigger, onPath, automationId, name, enabled }: Props) {
  // Keep the inputs across tabs. Changing the trigger or project remounts this component.
  const inputs = useInputs(flow, trigger);

  if (!visible) return null;

  return (
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={formStyle}>
      <WorkflowHint flow={flow} name={name} enabled={enabled} preview />
      <Inputs flow={flow} trigger={trigger} automationId={automationId} inputs={inputs} />
      <Results flow={flow} trigger={trigger} event={inputs.values} onPath={onPath} />
    </ScrollView>
  );
}

function Inputs({
  flow,
  trigger,
  automationId,
  inputs,
}: Pick<Props, "flow" | "trigger" | "automationId"> & { inputs: ReturnType<typeof useInputs> }) {
  const { values, setValues, scenario, dirty, title, status, expanded, expand, reset, load } = inputs;
  const [sheet, show] = useState<"json" | "samples" | "scenarios">();
  const close = () => show(undefined);
  const fields = useMemo(() => previewInputs(flow, trigger), [flow, trigger]);

  const otherFields = useMemo(
    () => scenarioInputs(trigger).filter(({ value }) => !fields.some((field) => field.value === value)),
    [fields, trigger],
  );

  const project = "projectId" in trigger;

  const sampleTitle =
    trigger.kind === "thread" ? "Load threads" : trigger.kind === "issue" ? "Load issues" : "Load pull requests";

  return (
    <>
      <SettingsGroupHeader
        title={[title, status].filter(Boolean).join(" · ")}
        description="Preview simulates the event. It never runs actions."
        actions={<Button title="Reset" variant="text" disabled={!dirty && !scenario} onPress={reset} />}
      />
      <View style={layout.actions}>
        <Button title="Import JSON" onPress={() => show("json")} />
        {project && <Button title={sampleTitle} disabled={!trigger.projectId} onPress={() => show("samples")} />}
        {automationId && <Button title="View scenarios" onPress={() => show("scenarios")} />}
      </View>
      {project && !trigger.projectId && <Notice>Choose a project in the trigger to load records.</Notice>}
      {!automationId && (
        <Notice>Save and reopen this workflow to save scenarios. Preview inputs reset when you leave.</Notice>
      )}
      {trigger.kind === "cron" && (
        <Segmented
          options={[
            { value: "cron", label: "Scheduled" },
            { value: "manual", label: "Manual" },
          ]}
          value={values.event}
          onChange={(event) => setValues({ ...values, event })}
        />
      )}
      {(expanded ? [...fields, ...otherFields] : fields).map(({ label, value }) => (
        <Field
          key={value}
          label={label}
          value={values[value]}
          maxLength={inputLimit(value)}
          multiline={value === "description"}
          style={value === "description" ? layout.description : undefined}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          onChangeText={(text) => setValues(normalizeEvent(trigger, { ...values, [value]: text }))}
        />
      ))}
      {otherFields.length > 0 && (
        <Button
          variant="text"
          title={expanded ? "Show fewer fields" : "Show all fields"}
          onPress={() => expand(!expanded)}
        />
      )}
      {sheet === "json" && (
        <ImportSheet
          trigger={trigger}
          values={values}
          onClose={close}
          onApply={(event) => {
            load(event, "Imported JSON");
            close();
          }}
        />
      )}
      {sheet === "samples" && project && (
        <SampleSheet
          trigger={trigger}
          onClose={close}
          onApply={(event) => {
            load(event, "Project data");
            close();
          }}
        />
      )}
      {sheet === "scenarios" && automationId && (
        <ScenarioSheet
          automationId={automationId}
          flow={flow}
          trigger={trigger}
          values={values}
          selected={scenario}
          onSelect={(item, values) => load(values, "Test data", item)}
          onClose={close}
        />
      )}
    </>
  );
}

function Results({ flow, trigger, event, onPath }: Pick<Props, "flow" | "trigger" | "onPath"> & { event: FlowEvent }) {
  const path = useMemo(() => flowPath(flow, event), [flow, event]);
  const targets = threadTargets(trigger);
  const previous = useRef<PreviewPath | undefined>(undefined);

  // Editing sample text updates the prompts, but only a new path needs to redraw the graph.
  useLayoutEffect(() => {
    if (previous.current && sameItems(previous.current, path, (a, b) => a.id === b.id && a.port === b.port)) return;
    previous.current = path;
    onPath(path);
  }, [path, onPath]);

  return (
    <View>
      <SettingsGroupHeader title="Preview path" />
      <View>
        {path.map((node, index) => (
          <PreviewStep key={node.id} node={node} event={event} targets={targets} first={index === 0} />
        ))}
      </View>
      {!path.some(({ step }) => !isTrigger(step) && step.kind !== "condition") && (
        <Notice>This path ends without an action.</Notice>
      )}
    </View>
  );
}

function PreviewStep({
  node: { step, port },
  event,
  targets,
  first,
}: {
  node: ReturnType<typeof flowPath>[number];
  event: FlowEvent;
  targets: ReturnType<typeof threadTargets>;
  first: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const title = "title" in step ? expandTemplate(step.title, event).trim() : "";
  const invalid = step.kind === "rename" && (!title || title.length > 200 || /\p{Cc}/u.test(title));

  const target =
    (step.kind === "rename" || step.kind === "message") && step.threadId
      ? targets.find(({ value }) => value === step.threadId)?.label
      : undefined;

  const detail =
    step.kind === "rename" ? title : "prompt" in step ? expandTemplate(step.prompt, event) : stepSummary(step);

  const invalidMessage = "prompt" in step && (!detail.trim() || detail.trim().length > 32_000);

  return (
    <View style={[layout.step, !first && layout.divider, { borderColor: c.line }]}>
      <View style={{ height: type.small.lineHeight, justifyContent: "center" }}>
        <Icon name={icons[step.kind]} color={c.icon} />
      </View>
      <View style={layout.content}>
        <Text
          accessibilityRole="header"
          style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}
        >
          {names[step.kind]}
          {step.kind === "condition" ? (port === "yes" ? " · Yes" : " · No") : ""}
        </Text>
        {step.kind === "create" && !!title && (
          <Text selectable style={[type.small, { color: c.text }]}>
            {title.slice(0, 200)}
          </Text>
        )}
        {!!target && <Text style={[type.small, { color: c.text }]}>{target}</Text>}
        {invalid ? (
          <Notice error>The new title needs 1 to 200 characters. Keep it on one line.</Notice>
        ) : invalidMessage ? (
          <Notice error>Use a message with 1 to 32,000 characters after filling in the event data.</Notice>
        ) : (
          <Text selectable style={[type.small, { color: c.soft }]}>
            {detail}
          </Text>
        )}
      </View>
    </View>
  );
}

const layout = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 },
  description: { maxHeight: 160 },
  step: { flexDirection: "row", gap: 8, paddingVertical: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  content: { flex: 1, minWidth: 0, gap: 4 },
});
