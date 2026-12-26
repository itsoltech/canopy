import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { runStatus } from "@canopy/domain/automation-runs";
import { stepSummary } from "@canopy/client-state/discovery/workflow-schedule";
import { useOverview } from "../../state/overview";
import { IconButton } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { PickerSheet, type PickerOption } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { Switch } from "../../ui/Switch";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import type { Workflow, useWorkflows } from "./resource";

type Choice = "edit" | "duplicate" | "run" | "delete" | "runs";

export function WorkflowRow({ row, action }: { row: Workflow; action: ReturnType<typeof useWorkflows>["action"] }) {
  const { trigger, item } = row;
  const { id, revision, enabled, name, graphJson } = item;
  const { projects } = useOverview();
  const project = trigger && "projectId" in trigger ? projects.find((p) => p.id === trigger.projectId)?.name : "";

  const summary = trigger
    ? [stepSummary(trigger), project].filter(Boolean).join(" · ")
    : "Update the app to edit this workflow.";

  const latest = item.runs[0];
  const c = useColors();
  const type = useTypography();
  const anchor = usePickerAnchor();
  const pending = useRef<Choice | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const edit = (mode: Choice) => router.push({ pathname: "/workflow", params: { id, mode } });

  const options: PickerOption<Choice>[] = [
    { value: "edit", label: "Edit workflow", icon: "pencil-square", disabled: !trigger },
    { value: "runs", label: "View runs", icon: "clock", disabled: !trigger },
    { value: "duplicate", label: "Duplicate workflow", icon: "square-2-stack", disabled: !trigger },
  ];

  if (trigger && !("event" in trigger))
    options.push({ value: "run", label: "Run now", icon: "play", disabled: !enabled });
  options.push({ value: "delete", label: "Delete workflow", icon: "trash", tone: "danger" });

  function choose() {
    const choice = pending.current;
    pending.current = undefined;

    if (!choice) return;

    if (choice !== "delete" && choice !== "run") return edit(choice);
    const remove = choice === "delete";
    const verb = remove ? "Delete workflow" : "Run workflow";
    confirm({
      title: verb + "?",
      description: remove
        ? "This removes “" + name + "” and its history. Existing threads stay in Canopy."
        : "This runs the saved steps in “" + name + "” now. Check the selected threads before you continue.",
      confirm: verb,
      danger: remove,
      action: () => {
        if (remove) void action.run((api) => api.deleteAutomation({ id, revision }));
        else void action.run((api) => api.runAutomation({ id, revision }));
      },
    });
  }

  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Pressable
          accessibilityRole="button"
          disabled={action.busy || !trigger}
          onPress={() => edit("edit")}
          style={{ flex: 1, minWidth: 0, gap: 3, minHeight: 44, justifyContent: "center" }}
        >
          <Text
            numberOfLines={2}
            style={[type.chrome, weightedFont(type.chrome.fontFamily, "medium"), { color: c.text }]}
          >
            {name}
          </Text>
          <Text
            numberOfLines={trigger?.kind === "cron" ? 3 : trigger ? 2 : undefined}
            style={[type.meta, { color: c.muted }]}
          >
            {summary}
          </Text>
        </Pressable>
        <View style={{ alignItems: "center" }}>
          <Switch
            label={"Enable " + name}
            size="sm"
            value={enabled}
            disabled={action.busy || !trigger}
            onChange={(value) =>
              void action.run((api) => api.saveAutomation({ id, revision, name, graphJson, enabled: value }))
            }
          />
          <Text style={[type.meta, { color: c.muted }]}>{enabled ? "Enabled" : "Paused"}</Text>
        </View>
        <IconButton
          ref={anchor}
          size="sm"
          label={"Actions for " + name}
          icon="ellipsis-horizontal"
          disabled={action.busy}
          onPress={() => setOpen(true)}
        />
        <PickerSheet
          title="Workflow actions"
          anchor={anchor}
          visible={open}
          sections={[{ options }]}
          onSelect={(value) => {
            pending.current = value;
          }}
          onClose={() => setOpen(false)}
          onDismiss={choose}
        />
      </View>
      {enabled && item.status ? <Text style={[type.meta, { color: c.muted }]}>{item.status}</Text> : null}
      {latest && (
        <Text style={[type.meta, { color: latest.status === "Failed" ? c.danger : c.muted }]}>
          Last run · {runStatus(latest)} · {new Date(latest.startedAt).toLocaleString()}
        </Text>
      )}
    </View>
  );
}
