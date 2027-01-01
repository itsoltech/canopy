import { useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  captureScenario,
  evaluateScenario,
  eventJson,
  parseEvent,
  scenarioLimit,
  type Scenario,
} from "@canopy/domain/automation-testing";
import type { FlowEvent, FlowGraph, Trigger } from "@canopy/domain/automations";
import { Button, Field, IconButton, Notice, Sheet } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { PickerRow } from "../../ui/Picker";
import { useTypography } from "../../ui/theme";
import { SettingsGroupHeader } from "../settings/SettingsGroup";
import type { SettingsApi } from "../settings/resource";
import { usePreviewRead, useScenarioSave } from "./preview-data";

export const pathLabels = {
  match: "Path matches",
  changed: "Path changed",
  incompatible: "Incompatible trigger",
};

interface Props {
  automationId: string;
  flow: FlowGraph;
  trigger: Trigger;
  values: FlowEvent;
  selected?: Scenario;
  onSelect: (scenario: Scenario | undefined, inputs: FlowEvent) => void;
  onClose: () => void;
}

function sameScenario(item: Scenario, selected?: Scenario) {
  return (
    item.name === selected?.name && item.eventJson === selected.eventJson && item.expectedPath === selected.expectedPath
  );
}

function ScenarioList({
  flow,
  trigger,
  scenarios,
  current,
  disabled,
  preview,
  remove,
}: {
  flow: FlowGraph;
  trigger: Trigger;
  scenarios: Scenario[];
  current?: Scenario;
  disabled: boolean;
  preview: (item: Scenario) => void;
  remove: (item: Scenario) => void;
}) {
  const rows = useMemo(
    () => scenarios.map((item) => ({ item, status: evaluateScenario(item, flow, trigger) }) as const),
    [scenarios, flow, trigger],
  );

  return (
    <View>
      <SettingsGroupHeader
        title={"Saved scenarios · " + scenarios.length + " / " + scenarioLimit}
        description="Tap a scenario to preview its saved inputs with the current steps."
      />
      {rows.map(({ item, status }) => (
        <PickerRow
          key={item.name}
          option={{
            label: item.name,
            value: item,
            wrapLabel: true,
            description: pathLabels[status],
            accessibilityLabel: "Preview “" + item.name + "”",
            disabled: disabled || status === "incompatible",
            accessory: (
              <IconButton
                icon="trash"
                label={"Delete “" + item.name + "”"}
                disabled={disabled}
                onPress={() => remove(item)}
              />
            ),
          }}
          selected={item === current}
          checkable="radio"
          onPress={() => preview(item)}
        />
      ))}
    </View>
  );
}

function ScenarioForm({
  flow,
  trigger,
  values,
  current,
  scenarios,
  busy,
  onSave,
}: Pick<Props, "flow" | "trigger" | "values"> & {
  current?: Scenario;
  scenarios: Scenario[];
  busy: boolean;
  onSave: (item: Scenario, update?: Scenario) => void;
}) {
  const [name, setName] = useState(current?.name ?? "");
  const [problem, setProblem] = useState("");
  const [review, setReview] = useState(false);
  const type = useTypography();
  const json = useMemo(() => (review ? eventJson(trigger, values) : ""), [review, trigger, values]);
  const full = scenarios.length >= scenarioLimit;

  function save(update?: Scenario) {
    let item: Scenario;

    try {
      item = captureScenario(name, flow, trigger, values);
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Check the name and test data.");

      return;
    }

    if (scenarios.some((other) => other !== update && other.name.toLowerCase() === item.name.toLowerCase())) {
      setProblem("A scenario already uses this name. Choose another name.");

      return;
    }

    onSave(item, update);
  }

  return (
    <View style={layout.form}>
      <Notice>
        Your gateway stores all inputs and the preview path. Remove secrets and private data before saving.
      </Notice>
      <Button variant="text" title={review ? "Hide inputs" : "Review inputs"} onPress={() => setReview(!review)} />
      {review && <Field label="Event JSON" value={json} readOnly multiline style={[type.mono, layout.review]} />}
      <Field
        label="Scenario name"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setProblem("");
        }}
        maxLength={80}
        editable={!busy}
      />
      {!!problem && <Notice error>{problem}</Notice>}
      <View style={layout.actions}>
        {current && <Button title="Update scenario" disabled={!name.trim() || busy} onPress={() => save(current)} />}
        {!full && (
          <Button
            title={current ? "Save as new" : "Save scenario"}
            disabled={!name.trim() || busy || name.trim() === current?.name}
            onPress={() => save()}
          />
        )}
      </View>
    </View>
  );
}

export function ScenarioSheet(props: Props) {
  const { automationId, flow, trigger, values, selected, onSelect, onClose } = props;

  const load = useCallback(
    (api: SettingsApi, signal: AbortSignal) =>
      api.listAutomationScenarios({ automationId }, { signal, timeoutMs: 20_000 }),
    [automationId],
  );

  const { data, error, refresh } = usePreviewRead(
    load,
    "Canopy couldn’t load scenarios. Check your connection and try again.",
  );

  const write = useScenarioSave(automationId);
  const current = data?.scenarios.find((item) => sameScenario(item, selected));
  const full = !!data && data.scenarios.length >= scenarioLimit;

  function preview(item: Scenario) {
    onSelect(item, parseEvent(trigger, item.eventJson));
    onClose();
  }

  async function save(item: Scenario, update?: Scenario) {
    if (!data) return;
    const next = update ? data.scenarios.map((other) => (other === update ? item : other)) : [...data.scenarios, item];

    if (await write.save(data.revision, next)) preview(item);
  }

  function remove(item: Scenario) {
    if (!data) return;
    confirm({
      title: "Delete scenario?",
      description: "This deletes “" + item.name + "” and its saved test data.",
      confirm: "Delete scenario",
      action: () =>
        void write
          .save(
            data.revision,
            data.scenarios.filter((other) => other !== item),
          )
          .then((ok) => {
            if (!ok) return;

            if (selected?.name === item.name) onSelect(undefined, values);
            onClose();
          }),
    });
  }

  function reload() {
    write.clear();
    refresh();
  }

  return (
    <Sheet
      visible
      title="Test scenarios"
      onClose={() => {
        if (selected && data && !current) onSelect(undefined, values);
        onClose();
      }}
    >
      {error || write.error ? (
        <>
          <Notice error>{error || write.error}</Notice>
          <Button title="Refresh" icon="arrow-path" onPress={reload} />
        </>
      ) : !data ? (
        <Notice>Loading scenarios…</Notice>
      ) : (
        <>
          {selected && !current && (
            <Notice>The saved scenario changed or no longer exists. Select it again or save a new scenario.</Notice>
          )}
          {(!full || current) && (
            <ScenarioForm
              flow={flow}
              trigger={trigger}
              values={values}
              current={current}
              scenarios={data.scenarios}
              busy={write.busy}
              onSave={(scenario, update) => void save(scenario, update)}
            />
          )}
          {full && <Notice>Delete a scenario to save another.</Notice>}
          {write.busy && <Notice>Saving changes…</Notice>}
          {data.scenarios.length > 0 && (
            <ScenarioList
              flow={flow}
              trigger={trigger}
              scenarios={data.scenarios}
              current={current}
              disabled={write.busy}
              preview={preview}
              remove={remove}
            />
          )}
        </>
      )}
    </Sheet>
  );
}

const layout = StyleSheet.create({
  form: { gap: 8 },
  review: { height: 180 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 },
});
