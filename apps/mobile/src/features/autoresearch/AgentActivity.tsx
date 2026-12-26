import type { ResearchRun } from "@canopy/domain/autoresearch";
import type { researchActivity, ResearchRole, ResearchSpeaker } from "@canopy/ui/autoresearch";
import { router } from "expo-router";
import { useContext, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useOverviewThread } from "../../state/overview-threads";
import { Button, Notice, Segmented, Sheet } from "../../ui/components";
import { SheetDragContext } from "../../ui/SheetDragArea";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useVisibility } from "../../ui/viewport";
import { ConnectionBanner } from "../navigation/ConnectionStatus";
import { AgentTranscript } from "./AgentTranscript";

type Choice = ResearchRole | "follow";

interface ActivityProps {
  activity: ReturnType<typeof researchActivity>;
  status: ResearchRun["status"];
  offline: boolean;
  waiting: boolean;
}

export function AgentActivity(props: ActivityProps) {
  const [open, setOpen] = useState(false);
  const visible = useVisibility();
  const destination = useRef("");

  function dismiss() {
    const id = destination.current;
    destination.current = "";
    setOpen(false);

    // Let the native sheet dismiss and release its watch before opening the full thread.
    if (id) router.push({ pathname: "/thread/[id]", params: { id } });
  }

  return (
    <>
      <Button
        title="Show agent activity"
        size="sm"
        reserveTouchTarget
        multiline
        icon="queue-list"
        variant={props.status === "running" ? "primary" : "secondary"}
        onPress={() => setOpen(true)}
      />
      {open && visible && (
        <Sheet visible compact title="Agent activity" scroll={false} onClose={dismiss}>
          <ActivityPanel
            {...props}
            onOpen={(id) => {
              destination.current = id;
            }}
          />
        </Sheet>
      )}
    </>
  );
}

function runStatus({ activity, status, offline, waiting }: ActivityProps, selected: ResearchSpeaker) {
  if (status === "running" && offline) return "Worker offline. Reconnect it to continue.";
  const active = activity.agents.find((agent) => agent.role === activity.active);
  const phase = waiting ? "Waiting for your input" : activity.status;

  return active && active.role !== selected.role ? [active.label, phase].join(" · ") : phase;
}

function ActivityPanel(props: ActivityProps & { onOpen: (id: string) => void }) {
  const { activity, status, offline, waiting, onOpen } = props;
  const { agents, preferred, active } = activity;
  const { close } = useContext(SheetDragContext);
  const [choice, setChoice] = useState<Choice>("follow");
  // Don't replace the transcript under a reader when a different agent takes over.
  const [reading, setReading] = useState<ResearchRole>();
  const role = choice === "follow" ? (reading ?? preferred) : choice;
  const agent = agents.find((item) => item.role === role) ?? agents[0];
  const thread = useOverviewThread(agent?.threadId || undefined);
  const ongoing = status === "running" || status === "paused";
  const available = !!agent?.threadId && !thread?.deletedAt;
  const c = useColors();
  const type = useTypography();

  if (!agent) return null;
  const options: { value: Choice; label: string }[] = agents.map(({ role, label }) => ({ value: role, label }));

  if (ongoing) options.unshift({ value: "follow", label: "Follow active" });

  function choose(value: Choice) {
    setChoice(value);

    if (reading !== (value === "follow" ? preferred : value)) setReading(undefined);
  }

  return (
    <>
      <View style={[layout.header, { borderColor: c.line }]}>
        <Text accessibilityLiveRegion="polite" style={[type.small, { color: c.soft }]}>
          {runStatus(props, agent)}
        </Text>
        {agents.length > 1 && (
          <Segmented
            compact
            wrap
            options={options}
            value={choice === "follow" && ongoing && agent.role === preferred ? "follow" : agent.role}
            onChange={choose}
          />
        )}
        <View style={[styles.row, layout.agent]}>
          <View style={layout.identity}>
            <Text style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
              {agent.label}
            </Text>
            <Text selectable numberOfLines={1} ellipsizeMode="middle" style={[type.small, { color: c.muted }]}>
              {agent.model || "Default model"}
            </Text>
          </View>
          {available && (
            <Button
              title="Open thread"
              multiline
              size="sm"
              reserveTouchTarget
              icon="chat-bubble-left-right"
              onPress={() => {
                onOpen(agent.threadId);
                close();
              }}
            />
          )}
        </View>
      </View>
      {available ? (
        <AgentTranscript
          key={agent.threadId}
          agent={agent}
          active={!offline && !waiting && active === agent.role}
          onReading={setReading}
        />
      ) : (
        <>
          <ConnectionBanner />
          <View style={layout.empty}>
            <Notice>
              {thread?.deletedAt
                ? "This thread no longer exists."
                : ongoing
                  ? "Activity appears here when this agent starts."
                  : "This agent has no thread."}
            </Notice>
          </View>
        </>
      )}
    </>
  );
}

const layout = StyleSheet.create({
  header: {
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  agent: { minHeight: 48, flexWrap: "wrap" },
  identity: { flexGrow: 1, flexShrink: 1, minWidth: 120, flexBasis: 120 },
  empty: { padding: 16 },
});
