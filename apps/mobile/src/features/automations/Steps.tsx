import { useRef, useState } from "react";
import type { ScheduleHistory } from "../settings/SchedulePattern";
import { Pressable, ScrollView, Text, View } from "react-native";
import { actions, icons, names, type Port } from "@canopy/domain/automation-editor";
import { isTrigger, type FlowGraph, type Trigger } from "@canopy/domain/automations";
import { Button, IconButton, Notice, Sheet } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { Icon } from "../../ui/Icon";
import { PickerSheet, type PickerSection } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useColors, useTypography } from "../../ui/theme";
import { SettingsGroup, SettingsRow } from "../settings/SettingsGroup";
import { StepFields } from "./fields/StepFields";
import { StepHint } from "./WorkflowHint";
import { connect, insert, type orderedSteps, remove, stepExcerpt, targets, type WorkflowNode } from "./workflow-graph";

export type Controls = {
  ordered: ReturnType<typeof orderedSteps>;
  flow: FlowGraph;
  trigger: Trigger;
  change: (flow: FlowGraph) => void;
  edit: (id: string) => void;
  schedule: ScheduleHistory;
};

function Output({ controls, source, port }: { controls: Controls; source: WorkflowNode; port: Port }) {
  const { flow, trigger, change, edit } = controls;
  const c = useColors();
  const type = useTypography();
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState<boolean>();
  const pending = useRef<string | undefined>(undefined);
  const to = flow.links.find((link) => link.from === source.id && link.port === port)?.to;
  const label = { yes: "If yes", no: "If no", next: "Next step" }[port];
  const choices = open !== undefined || flow.nodes.length >= 40 ? targets(flow, source.id) : [];
  const next = controls.ordered.find((row) => row.node.id === to);
  const action = next ? "Insert step" : "Add step";
  const sections: PickerSection<string>[] = [];

  if (flow.nodes.length < 40)
    sections.push({
      title: action,
      options: actions.map((kind) => ({ value: kind, label: names[kind], icon: icons[kind] })),
    });

  if (choices.length)
    sections.push({
      title: "Connect to a step",
      options: [
        ...choices.map(({ node, label }) => ({
          value: "link:" + node.id,
          label,
          description: stepExcerpt(node.step),
          disabled: node.id === to,
        })),
        { value: "link:", label: "End here", disabled: !to },
      ],
    });

  function choose() {
    const selection = pending.current;
    pending.current = undefined;
    setOpen(undefined);

    if (!selection) return;
    const kind = actions.find((value) => value === selection);

    if (!kind) change(connect(flow, { from: source.id, port, to: selection.slice(5) }));
    else {
      const result = insert(flow, trigger, source, port, kind);
      change(result.flow);
      edit(result.id);
    }
  }

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={[type.meta, { color: c.muted }]}>{label}</Text>
      <Pressable
        ref={anchor}
        accessibilityRole="button"
        disabled={!sections.length}
        accessibilityLabel={label + ", " + (next?.label ?? "End here") + ". Change connection"}
        onPress={() => setOpen(true)}
        style={{
          flex: 1,
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 6,
        }}
      >
        <Text style={[type.chrome, { flexShrink: 1, color: sections.length ? c.accent : c.muted }]}>
          {next?.label ?? (flow.nodes.length < 40 ? action : "End here")}
        </Text>
        {!!sections.length && <Icon name={next ? "chevron-down" : "plus"} color={c.accent} />}
      </Pressable>
      {open !== undefined && (
        <PickerSheet
          title={label}
          anchor={anchor}
          visible={open}
          sections={sections}
          onSelect={(value) => {
            pending.current = value;
          }}
          onClose={() => setOpen(false)}
          onDismiss={choose}
        />
      )}
    </View>
  );
}

function Outputs({ controls, node }: { controls: Controls; node: WorkflowNode }) {
  return node.step.kind === "condition" ? (
    <>
      <Output controls={controls} source={node} port="yes" />
      <Output controls={controls} source={node} port="no" />
    </>
  ) : (
    <Output controls={controls} source={node} port="next" />
  );
}

export function Steps({ controls }: { controls: Controls }) {
  const { edit } = controls;

  return (
    <SettingsGroup title="Steps">
      {controls.ordered.map(({ node, label }) => (
        <View key={node.id}>
          <SettingsRow
            title={label}
            description={stepExcerpt(node.step)}
            leading={<Icon name={icons[node.step.kind]} />}
            onPress={() => edit(node.id)}
          />
          <Outputs controls={controls} node={node} />
        </View>
      ))}
    </SettingsGroup>
  );
}

export function StepSheet({ controls, id, problem }: { controls: Controls; id: string; problem?: string }) {
  const { flow, trigger, change, edit } = controls;
  const row = controls.ordered.find((entry) => entry.node.id === id);

  if (!row) return null;
  const { node, label } = row;
  const close = () => edit("");

  const discard = () =>
    confirm({
      title: "Remove step?",
      confirm: "Remove step",
      description:
        flow.links.filter((edge) => edge.from === id).length > 1
          ? "This disconnects both branches. Reconnect or remove their steps before saving."
          : "This removes “" + names[node.step.kind] + "” from the workflow.",
      action: () => {
        change(remove(flow, id));
        close();
      },
    });

  return (
    <Sheet
      visible
      title={label}
      onClose={close}
      scroll={false}
      footer={
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          {!isTrigger(node.step) ? <IconButton icon="trash" label="Remove step" onPress={discard} /> : <View />}
          <Button title="Done" variant="primary" onPress={close} />
        </View>
      }
    >
      <ScrollView
        key={id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 12, width: "100%", maxWidth: 600, alignSelf: "center" }}
      >
        {problem ? <Notice error>{problem}</Notice> : <StepHint step={node.step} />}
        <StepFields
          step={node.step}
          schedule={controls.schedule}
          trigger={trigger}
          onChange={(step) => change({ ...flow, nodes: flow.nodes.map((n) => (n.id === id ? { ...node, step } : n)) })}
        />
        <Outputs controls={controls} node={node} />
        {flow.nodes.length >= 40 && <Notice>Remove a step to add another. A workflow can have up to 40 steps.</Notice>}
      </ScrollView>
    </Sheet>
  );
}
