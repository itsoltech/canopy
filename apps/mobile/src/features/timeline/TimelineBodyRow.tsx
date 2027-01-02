import { memo } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import type { ui } from "@canopy/contracts";
import { ShellMessage } from "../../ui/ShellMessage";
import { useMotion } from "../../ui/motion";
import { QuoteItem } from "../quotes/QuoteAction";
import { ItemView } from "./ItemView";
import { TurnDay } from "./TurnStart";
import type { StandaloneMessage } from "../threads/timeline-entries";
import { BackgroundNoteRow, ChecksNoteRow, NoticeRow, WatchdogNoteRow } from "./NoticeRows";
import type { BodyRow } from "./turn-plan";
import { deliveredSteerNote } from "@canopy/client-state/steer-note";
import { UserMessageView } from "./UserMessageView";
import { ThreadScrollItem } from "../../ui/thread-scroll-items";

const styles = StyleSheet.create({
  workMessage: { paddingVertical: 8 },
  standalone: { gap: 12, paddingBottom: 12 },
});

export function StandaloneMessageView({ row, newDay }: { row: StandaloneMessage; newDay: ui.Turn["startedAt"] }) {
  return (
    <View style={styles.standalone}>
      {newDay && <TurnDay date={new Date(Number(newDay.seconds) * 1000)} />}
      <SpeechMessage row={row} />
    </View>
  );
}

export function SpeechMessage({ row }: { row: StandaloneMessage }) {
  return (
    <ThreadScrollItem id={`item:${row.item.itemId}`}>
      <ItemView node={{ item: row.item, firstSeq: row.firstSeq, completedAt: row.completedAt, children: [] }} />
    </ThreadScrollItem>
  );
}

/** Unchanged body rows retain their rendered subtree when a neighboring disclosure toggles. */
export const BodyRowView = memo(function BodyRowView({
  row,
  steers,
  ended,
  inWork = false,
}: {
  row: BodyRow;
  steers: readonly ui.Steer[];
  ended: boolean;
  inWork?: boolean;
}) {
  const { rise } = useMotion();

  if (row.kind === "notice" && !row.notice.notice) return null;
  const workMessage = inWork && row.kind === "item" && row.node.item.content.case === "agentMessage";

  return (
    <ThreadScrollItem id={row.key}>
      <Animated.View entering={rise.entering} style={workMessage && styles.workMessage}>
        <BodyRowContent row={row} steers={steers} ended={ended} />
      </Animated.View>
    </ThreadScrollItem>
  );
});

function BodyRowContent({ row, steers, ended }: { row: BodyRow; steers: readonly ui.Steer[]; ended: boolean }) {
  if (row.kind === "notice")
    return row.notice.notice ? <NoticeRow notice={row.notice.notice} state={row.notice} /> : null;
  const content = row.node.item.content;

  if (row.steer && content.case === "userMessage") {
    const steer = steers.find((s) => s.id === content.value.clientId);

    if (steer?.shellCommand !== undefined)
      return <ShellMessage command={steer.shellCommand} result={steer.shellResult} status={steer.status} />;

    if (steer?.backgroundItemIds.length) return <BackgroundNoteRow itemIds={steer.backgroundItemIds} />;

    if (steer?.prChecks.length) return <ChecksNoteRow notes={steer.prChecks} />;

    if (steer?.watchdogs.length) return <WatchdogNoteRow notes={steer.watchdogs} />;

    return (
      <QuoteItem.Provider value={row.node.item.itemId}>
        <UserMessageView
          sentAt={steer?.createdAt}
          viaMcp={steer?.viaMcp}
          shortcuts={steer?.playfulShortcuts}
          text={steer?.text ?? content.value.text}
          mentions={steer?.mentions ?? content.value.mentions}
          attachments={steer?.attachments ?? []}
          note={deliveredSteerNote(steer)}
          sourceThreadId={steer?.sourceThreadId || content.value.authorAgentId}
          sender={steer?.sender}
          quotes={steer?.quotes}
        />
      </QuoteItem.Provider>
    );
  }

  return <ItemView node={row.node} turnEnded={ended} />;
}
