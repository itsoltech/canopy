import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import type { DestinationExample, DraftExample, ExploreTask } from "@canopy/client-state/discovery/catalog";
import { exampleInput } from "@canopy/client-state/discovery/example-input";
import { workflowTemplate } from "@canopy/client-state/discovery/workflow-examples";
import { Button, Segmented } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useAppearance } from "../../state/appearance";
import { useDevicePreferences } from "../settings/device-preferences";
import { useOpenSettingsSection } from "../settings/navigation";
import { PullRequestsSheet } from "../trackers/TrackerSheets";
import { useDiscovery, useGuide } from "./actions";
import { DiscoveryHint } from "./DiscoveryHint";
import { Sample } from "./Examples";
import { TipMenu } from "./TipMenu";
import { requiresApproval, useAvailability, usePlacement, projectLabel } from "./availability";
import { PlacementFields } from "./PlacementFields";

function needs(task: ExploreTask) {
  if (task.id === "phone") return "This phone is paired. Open Devices to review your connection or pair another phone.";

  if (task.id === "reminder")
    return "Choose a thread or start a new one each time. Keep Canopy running. Queued work starts when your computer reconnects.";

  return task.needs;
}

export function TaskDetail({ task, projectId, own }: { task: ExploreTask; projectId?: string; own?: boolean }) {
  const c = useColors();
  const settings = useOpenSettingsSection();
  const { modules, tipsEnabled } = useAppearance();
  const { view, viewLoaded, setView } = useDevicePreferences();
  const guide = useGuide();
  const variant = exampleInput(task);
  const [mode, setMode] = useState(own && variant ? "own" : "sample");
  const personal = mode === "own" && variant;
  const permission = task.destination?.module ?? (task.destination ? undefined : "threads");
  const blocked = permission && !modules.includes(permission);
  const recent = view.recentExamples;
  const focused = useIsFocused();
  useEffect(() => {
    if (focused && viewLoaded && recent[0] !== task.id)
      setView({ recentExamples: [task.id, ...recent.filter((id) => id !== task.id)].slice(0, 4) });
  }, [setView, task.id, viewLoaded, recent, focused]);

  return (
    <>
      <Text accessibilityRole="header" style={[styles.title, { color: c.text }]}>
        {task.title}
      </Text>
      {variant && (
        <Segmented
          value={mode}
          onChange={setMode}
          wrap
          options={[
            { label: "Example", value: "sample" },
            { label: variant.label, value: "own" },
          ]}
        />
      )}
      <Sample message={personal ? personal.instruction : task.message} result={personal ? undefined : task.result} />
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
          {personal ? "Add your material" : "What you need"}
        </Text>
        <Text style={[styles.body, { color: c.muted }]}>{personal ? personal.hint : needs(task)}</Text>
      </View>
      <DiscoveryHint
        stage={1}
        text={
          blocked
            ? "Open General and turn on the required module."
            : task.destination
              ? "Open the feature to continue with the guide."
              : "Review the computer and permissions, then open the draft. You can edit it before sending."
        }
      />
      {blocked ? (
        <Button
          title={permission === "bots" ? "Turn on Bots in General" : "Turn on Threads in General"}
          onPress={() => settings("general")}
        />
      ) : task.destination ? (
        <Destination task={task} />
      ) : (
        <Draft task={task} projectId={projectId} message={personal ? personal.instruction + "\n\n" : task.message} />
      )}
      {tipsEnabled && !guide.active && (
        <View style={[styles.row, { paddingRight: 8 }]}>
          <View style={{ flex: 1 }}>
            <Button
              title="Show me how"
              icon="question-mark-circle"
              multiline
              reserveTouchTarget
              onPress={guide.start}
            />
          </View>
          <TipMenu />
        </View>
      )}
      {tipsEnabled && !!task.tip && <Text style={[styles.meta, { color: c.muted }]}>{task.tip}</Text>}
    </>
  );
}

function Draft({ task, projectId, message }: { task: DraftExample; projectId?: string; message: string }) {
  const data = useAvailability(!!task.connector);
  const place = usePlacement(data, task.connector ?? "", projectId, task.project, task.tool);
  const { draft } = useDiscovery();
  const c = useColors();
  const { run } = place;
  const askFirst = requiresApproval(task);
  const allowed = run && (!task.connector || (!place.missing.length && data.access.data && !data.access.error));

  return (
    <View style={{ gap: 12 }}>
      <PlacementFields data={data} place={place} task={task.id} source={task.connector} tool={task.tool} />
      {allowed && run && (
        <>
          <Text style={[styles.meta, { color: c.muted }]}>
            {projectLabel(run.project)} on “{run.worker.name}” with {askFirst ? "Ask first" : "Read only"} permissions.
          </Text>
          <Button
            title="Open draft"
            variant="primary"
            onPress={() =>
              draft({
                message,
                task: task.id,
                projectId: run.project.id,
                workspaceId: run.workspace.id,
                workerId: run.worker.id,
                askFirst,
              })
            }
          />
        </>
      )}
    </View>
  );
}

function Destination({ task }: { task: DestinationExample }) {
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();
  const open = useOpenSettingsSection();
  const actions = useDiscovery();
  const [pulls, showPulls] = useState(false);
  const template = workflowTemplate(task.id);

  function go() {
    const settings = (section: string, topic: string) => {
      const scope = { topic, fromTask: task.id };
      open(section, discovery ? { ...scope, discovery } : scope);
    };

    if (template) actions.workflow({ template });
    else if (task.id === "review-pr") showPulls(true);
    else if (task.id === "personal-bot") actions.bot(undefined, "personal");
    else if (task.id === "reminder") actions.schedule({});
    else if (task.id === "slack-bot") settings("connectors", "messaging");
    else if (task.id === "phone") settings("mobile", "pairing");
    else if (task.id === "memory") settings("memory", "notes");
    else if (task.id === "skill") settings("agent-environment", "skills");
  }

  return (
    <>
      <Button title={task.id === "phone" ? "Open Devices" : task.destination.label} variant="primary" onPress={go} />
      {pulls && <PullRequestsSheet onClose={() => showPulls(false)} />}
    </>
  );
}
