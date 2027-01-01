import { documentTarget } from "@canopy/domain/autoresearch";
import { itemTargetLabel, removeItemTarget } from "@canopy/ui/autoresearch-plans";
import { router, useIsFocused } from "expo-router";
import { useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useOverviewThread } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { Button, IconButton, Notice } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import type { RunDraft } from "./setup/config";
import { draftsFor, sameSetup, type ResearchDraft } from "./setup/drafts";
import { useProposal } from "./setup/useProposal";

const methods = { sources: "Web sources", measure: "Experiment", scenario: "Scenario file" };

function useStatus(session: ResearchDraft) {
  const { online } = useSession();
  const { fields, starting, error } = session.getSetup();
  const { turn, sending, error: delivery } = session.getPlan();
  const thread = useOverviewThread(turn?.reply.status === "running" ? turn.reply.threadId : undefined);
  const { error: readError } = useProposal(session, turn, true);

  if (starting) return "Starting run…";

  if (error) return "Check run history";

  if (sending) return "Sending message…";

  if (delivery) return "Check message delivery";

  if (turn?.reply.status === "running" && !online) return "Reconnect to check the plan";

  if (readError) return "Open to retry loading the reply";

  if (!turn) return fields.agent?.model;

  if (turn.reply.status === "running") return thread?.status === "waiting_input" ? "Needs input" : "Planning…";

  if (turn.reply.status === "failed") return "Check the reply";

  if (turn.applied) return "Proposal applied";

  if (!turn.reply.config) return "Reply ready";

  return sameSetup(turn.draft, fields) ? "Proposal ready" : "Setup changed";
}

function instructionTitle(fields: RunDraft) {
  const instructions = fields.advanced.instructions ?? "";
  const target = documentTarget({ mode: fields.mode, instructions });

  return target ? removeItemTarget(instructions).trim() || itemTargetLabel(target) : instructions.trim();
}

function title(session: ResearchDraft) {
  const { fields } = session.getSetup();
  const { turn, earlier, message } = session.getPlan();

  const text = (
    fields.question.trim() ||
    earlier[0]?.message ||
    turn?.message ||
    message.trim() ||
    fields.scenarioPath.trim() ||
    fields.metric.trim() ||
    instructionTitle(fields) ||
    "Untitled draft"
  ).replace(/\s+/g, " ");

  return text.length > 120 ? text.slice(0, 120).trimEnd() + "…" : text;
}

export function DiscardDraft({ session, inline = false }: { session: ResearchDraft; inline?: boolean }) {
  const saved = useSyncExternalStore(session.subscribe, () => inline || session.saved);
  const { starting } = session.getSetup();

  function discard() {
    const { sending, turn } = session.getPlan();

    const effect =
      sending || turn?.reply.status === "running"
        ? "Discarding the draft won’t stop the agent."
        : "Existing threads and runs stay in Canopy.";

    confirm({
      title: "Discard draft?",
      description: `You’ll lose this setup and any unsent message. ${effect}`,
      confirm: "Discard draft",
      action: () => session.discard(),
    });
  }

  return inline ? (
    <IconButton icon="trash" label={`Discard draft “${title(session)}”`} disabled={starting} onPress={discard} />
  ) : (
    <Button
      size="sm"
      reserveTouchTarget
      title="Discard draft"
      variant="text"
      disabled={!saved || starting}
      onPress={discard}
    />
  );
}

function DraftRow({ session }: { session: ResearchDraft }) {
  const c = useColors();
  const type = useTypography();
  const { fields } = session.getSetup();
  const detail = useStatus(session);

  return (
    <View style={[styles.row, styles.divider, { borderColor: c.line }]}>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: "/autoresearch", params: { create: "1", draft: session.id } })}
        style={({ pressed }) => [styles.fill, layout.item, pressed && { backgroundColor: c.pressed }]}
      >
        <Text numberOfLines={2} style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
          {title(session)}
        </Text>
        <Text numberOfLines={2} accessibilityLiveRegion="polite" style={[type.small, { color: c.muted }]}>
          {[methods[fields.mode], detail].filter(Boolean).join(" · ")}
        </Text>
      </Pressable>
      <DiscardDraft session={session} inline />
    </View>
  );
}

export function useDrafts() {
  const { queries } = useSession();
  const book = draftsFor(queries);
  const focused = useIsFocused();
  useSyncExternalStore(book.subscribe, () => (focused ? book.snapshot() : 0));

  return Array.from(book.entries.values()).reverse();
}

export function Drafts({ entries, action }: { entries: ResearchDraft[]; action: ReactNode }) {
  const type = useTypography();
  const c = useColors();

  return (
    <View style={layout.section}>
      <View style={[styles.row, layout.heading]}>
        <Text
          accessibilityRole="header"
          style={[styles.fill, type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
        >
          Drafts
        </Text>
        {action}
      </View>
      <Notice>Drafts stay on this device until you restart Canopy or change the pairing.</Notice>
      {entries.map((session) => (
        <DraftRow key={session.id} session={session} />
      ))}
    </View>
  );
}

const layout = StyleSheet.create({
  section: { gap: 6 },
  heading: { gap: 12, flexWrap: "wrap" },
  item: { minWidth: 0, minHeight: 48, paddingVertical: 12, gap: 4 },
});
