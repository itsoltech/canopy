import type { ui } from "@canopy/contracts";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAppearance } from "../../state/appearance";
import { useOverviewThread } from "../../state/overview-threads";
import { Button, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";

export function History({
  item,
  refresh,
  refreshing,
}: {
  item: ui.Automation;
  refresh: () => void;
  refreshing: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const { threadsEnabled } = useAppearance();

  return (
    <View style={layout.list}>
      <View style={styles.row}>
        <View style={layout.summary}>
          {item.enabled && !!item.status && <Text style={[type.small, { color: c.text }]}>{item.status}</Text>}
          {!!item.nextRunAt && (
            <Text style={[type.small, { color: c.muted }]}>
              Next check · {new Date(item.nextRunAt).toLocaleString()}
            </Text>
          )}
          {!item.runs.length && <Notice>No runs yet</Notice>}
        </View>
        <Button
          title="Refresh"
          label="Refresh run history"
          size="sm"
          icon="arrow-path"
          busy={refreshing}
          onPress={refresh}
          reserveTouchTarget
        />
      </View>
      {!threadsEnabled && item.runs.some((run) => run.threadIds.length > 0) && (
        <Notice>Turn on Threads to open threads from these runs.</Notice>
      )}
      {item.runs.map((run) => (
        <View key={run.id} style={[layout.run, { borderColor: c.line }]}>
          <Text
            accessibilityRole="header"
            style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}
          >
            {run.status} · {run.event}
          </Text>
          <Text style={[type.meta, { color: c.muted }]}>{new Date(run.startedAt).toLocaleString()}</Text>
          {!!run.detail && (
            <Text selectable style={[type.small, { color: c.soft }]}>
              {run.detail}
            </Text>
          )}
          {run.status === "Interrupted" && (
            <Text style={[type.small, { color: c.warning }]}>
              Some steps may have finished. Check your threads before running again.
            </Text>
          )}
          {threadsEnabled && run.threadIds.map((id) => <RunThread key={id} id={id} />)}
        </View>
      ))}
    </View>
  );
}

function RunThread({ id }: { id: string }) {
  const thread = useOverviewThread(id);
  const c = useColors();
  const type = useTypography();

  if (thread?.deletedAt) return null;

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={thread?.title ? `Open thread “${thread.title}”` : "Open thread"}
      onPress={() => {
        router.push({ pathname: "/thread/[id]", params: { id } });
      }}
      style={({ pressed }) => [styles.row, layout.link, pressed && { backgroundColor: c.pressed }]}
    >
      <Icon name="chat-bubble-left-right" color={c.accent} />
      <Text style={[type.small, styles.fill, { color: c.accent }]}>{thread?.title || "Open thread"}</Text>
      <Icon name="chevron-right" color={c.icon} />
    </Pressable>
  );
}

const layout = StyleSheet.create({
  list: { gap: 12 },
  summary: { flex: 1, minWidth: 0, gap: 4 },
  run: { gap: 4, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  link: { minHeight: 48, borderRadius: 6 },
});
