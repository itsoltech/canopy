import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatSpan } from "@canopy/domain/format";
import { Button, EmptyState } from "../../ui/components";
import { RequestCountdown } from "../../ui/RequestCountdown";
import { styles, useColors } from "../../ui/theme";
import { useTimeLabel } from "../../ui/time";
import { useViewportVisibility, VisibilityScope } from "../../ui/viewport";
import { ViewportScrollView } from "../../ui/ViewportScrollView";
import { groups, type Decision, type Source } from "./decision";
import type { DecisionQueue } from "./useDecisionQueue";

export function Waiting({ createdAt }: { createdAt: number }) {
  const c = useColors();
  const elapsed = useTimeLabel((now) => formatSpan(now - createdAt), !!createdAt);

  if (!createdAt) return null;

  return <Text style={[styles.caption, layout.wait, { color: c.muted }]}>Waiting {elapsed}</Text>;
}

const DecisionRow = memo(function DecisionRow({ row, onSelect }: { row: Decision; onSelect: (row: Decision) => void }) {
  const c = useColors();
  const { ref, onLayout, visible } = useViewportVisibility();
  const expiresAt = row.kind === "thread" ? row.interaction.expiresAt : row.approval.expiresAt;

  return (
    <Pressable
      ref={ref}
      onLayout={onLayout}
      accessibilityRole="button"
      onPress={() => onSelect(row)}
      style={({ pressed }) => [
        layout.row,
        { borderTopColor: c.rule, backgroundColor: pressed ? c.pressed : undefined },
      ]}
    >
      <Text style={[styles.overlayMeta, { color: c.muted }]} numberOfLines={2}>
        {row.label} · {row.source.origin}
      </Text>
      <Text style={[styles.label, { color: c.text }]} numberOfLines={2}>
        {row.source.name}
      </Text>
      {row.summary ? (
        <Text style={[styles.overlay, { color: c.body }]} numberOfLines={2}>
          {row.summary}
        </Text>
      ) : null}
      <VisibilityScope visible={visible}>
        <View style={layout.timing}>
          <Waiting createdAt={row.createdAt} />
          <RequestCountdown expiresAt={expiresAt} pending style={layout.expiry} />
        </View>
      </VisibilityScope>
    </Pressable>
  );
});

export function DecisionList({
  queue,
  onSelect,
  onOpen,
}: {
  queue: DecisionQueue;
  onSelect: (row: Decision) => void;
  onOpen: (source: Source) => void;
}) {
  const c = useColors();
  const { loading, decisions, unavailable, failed } = queue;
  const error = unavailable || failed.length > 0;

  return (
    <ViewportScrollView contentContainerStyle={layout.list}>
      {groups.map((label) => {
        const rows = decisions.filter((d) => d.group === label);

        if (!rows.length) return null;

        return (
          <View key={label}>
            <Text accessibilityRole="header" style={[styles.label, layout.header, { color: c.text }]}>
              {label} · {rows.length}
            </Text>
            {rows.map((row) => (
              <DecisionRow key={row.key} row={row} onSelect={onSelect} />
            ))}
          </View>
        );
      })}
      {loading && (
        <Text accessibilityLiveRegion="polite" style={[styles.overlay, { color: c.muted }]}>
          Loading requests…
        </Text>
      )}
      {error && (
        <View style={layout.failure}>
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={[styles.overlay, { color: c.danger }]}
          >
            Could not load some requests. Check your connection.
          </Text>
          {failed.map((source) => (
            <Button
              key={source.key}
              variant="ghost"
              multiline
              title={`Open ${source.kind === "bot" ? "chat" : "thread"} · ${source.name}`}
              onPress={() => onOpen(source)}
            />
          ))}
          <Button title="Try again" onPress={queue.refresh} />
        </View>
      )}
      {!loading && !error && !decisions.length && <EmptyState title="No open requests" />}
    </ViewportScrollView>
  );
}

const layout = StyleSheet.create({
  list: { padding: 16, gap: 16, width: "100%", maxWidth: 600, alignSelf: "center" },
  header: { paddingHorizontal: 8, paddingBottom: 8 },
  row: { paddingVertical: 12, paddingHorizontal: 8, gap: 4, borderTopWidth: StyleSheet.hairlineWidth },
  timing: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12 },
  expiry: { minWidth: 0, textAlign: "left" },
  wait: { fontVariant: ["tabular-nums"] },
  failure: { gap: 12 },
});
