import { needsYou } from "@canopy/domain/thread-activity";
import {
  researchTranscript,
  type ResearchLine,
  type ResearchRole,
  type ResearchSpeaker,
} from "@canopy/ui/autoresearch";
import { memo, useCallback, useEffect, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { useThreadSnapshot } from "../../state/thread";
import { LatestButton, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { Markdown } from "../../ui/markdown/Markdown";
import { useReducedMotion } from "../../ui/motion";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useFollowingList } from "../../ui/useFollowingList";
import { ConnectionBanner } from "../navigation/ConnectionStatus";

interface TranscriptProps {
  agent: ResearchSpeaker;
  active: boolean;
  onReading: (role: ResearchRole | undefined) => void;
}

const lineKey = (line: ResearchLine) => line.key;

/** One watch per open sheet. The thread hook handles focus, backgrounding and reconnects. */
export function AgentTranscript({ agent, active, onReading }: TranscriptProps) {
  const { snapshot, stream } = useThreadSnapshot(agent.threadId);
  const current = snapshot?.thread?.id === agent.threadId ? snapshot : undefined;
  const latestFirst = useMemo(() => [...researchTranscript(current)].reverse(), [current]);
  const { listProps, atBottom, showLatest, resumeFollowing } = useFollowingList<ResearchLine>();
  const reduced = useReducedMotion();
  const connected = stream.connection === "live";
  const waiting = connected && !!current?.thread && needsYou(current.thread);
  const live = active && connected && !waiting && current?.thread?.status === "running";

  useEffect(() => {
    onReading(atBottom ? undefined : agent.role);
  }, [atBottom, agent.role, onReading]);

  const renderItem = useCallback(
    ({ item }: { item: ResearchLine }) => (
      <ActivityLine
        kind={item.kind}
        title={item.title}
        text={item.text}
        truncated={item.truncated}
        failed={item.state === "failed"}
        working={live && item.state === "working"}
      />
    ),
    [live],
  );

  return (
    <View style={styles.fill}>
      <ConnectionBanner stream={stream} showSyncing />
      <Animated.FlatList
        {...listProps}
        style={styles.fill}
        contentContainerStyle={layout.list}
        data={latestFirst}
        keyExtractor={lineKey}
        initialNumToRender={10}
        maxToRenderPerBatch={6}
        windowSize={7}
        renderItem={renderItem}
        ListHeaderComponent={
          waiting ? (
            <Notice>Open the thread to respond.</Notice>
          ) : connected && (!latestFirst.length || latestFirst[0]?.kind === "turn") ? (
            <Notice>{live ? "Waiting for the first update…" : "No updates yet"}</Notice>
          ) : undefined
        }
      />
      <View pointerEvents="box-none" style={layout.latest}>
        <LatestButton visible={!atBottom} onPress={reduced ? resumeFollowing : showLatest} />
      </View>
    </View>
  );
}

type LineProps = Pick<ResearchLine, "kind" | "title" | "text" | "truncated"> & {
  failed: boolean;
  working: boolean;
};

function lineStatus(kind: ResearchLine["kind"], failed: boolean, working: boolean) {
  if (failed) return kind === "turn" ? "Unfinished" : "Unsuccessful";

  if (!working) return "";

  return { turn: "Live", message: "Writing…", action: "In progress" }[kind];
}

const ActivityLine = memo(function ActivityLine({ kind, title, text, truncated, failed, working }: LineProps) {
  const c = useColors();
  const type = useTypography();
  const turn = kind === "turn";
  const message = kind === "message";
  const color = failed ? c.danger : working ? c.working.text : turn ? c.text : c.soft;
  const titleType = turn ? type.body : type.small;
  const state = lineStatus(kind, failed, working);

  return (
    <View style={[layout.line, turn && layout.turn, { borderColor: c.line }]}>
      <View style={styles.row}>
        {!turn && <Icon name={message ? "chat-bubble-left" : "wrench"} color={color} />}
        <Text
          accessibilityRole={turn ? "header" : "text"}
          style={[styles.fill, titleType, weightedFont(titleType.fontFamily, turn ? "semibold" : "medium"), { color }]}
        >
          {title}
        </Text>
        {!!state && <Text style={[type.meta, { color }]}>{state}</Text>}
      </View>
      {!!text &&
        (message ? (
          <Markdown text={text} />
        ) : (
          <Text selectable style={[type.small, { color: c.muted }]}>
            {text}
          </Text>
        ))}
      {truncated && <Text style={[type.meta, { color: c.muted }]}>Open the thread for the full text.</Text>}
    </View>
  );
});

const layout = StyleSheet.create({
  list: { flexGrow: 1, justifyContent: "flex-end", paddingHorizontal: 16, paddingVertical: 8 },
  line: { paddingVertical: 8, gap: 4 },
  turn: { paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
  latest: { position: "absolute", bottom: 0, left: 0, right: 0 },
});
