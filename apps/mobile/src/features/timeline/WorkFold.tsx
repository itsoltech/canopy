import { thinkingDelay } from "@canopy/client-state/playful";
import { useBriefLine } from "../playful/mode";
import { Pressable, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { formatSpan } from "@canopy/domain/format";
import { Rule } from "../../ui/Badge";
import { LiveText } from "../../ui/LiveText";
import { useAnchoredToggle } from "../../ui/feed-anchor";
import { font, styles, useColors } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { Chevron } from "../../ui/MotionViews";
import type { WorkSummary } from "./turn-plan";
import { ItemStatus } from "@canopy/contracts";
import type { IconName } from "@canopy/ui/icons";
import { Icon } from "../../ui/Icon";
import { ItemStatusIcon } from "./ItemStatusIcon";
import { activityHeader, compactActivityIconSize } from "./activity-header";
import { useLiveTime } from "../../ui/time";
import { useViewportVisibility } from "../../ui/viewport";
import { useSettled } from "../../ui/useSettled";
import { WORK_HINT_SETTLE_MS } from "@canopy/client-state/work-summary";

export type { WorkSummary } from "./turn-plan";

/** The clock updates just the label, including its clipped highlight copies. */
function WorkingTitle({ summary, starting, locked }: { summary: WorkSummary; starting: boolean; locked: boolean }) {
  const viewport = useViewportVisibility();
  const now = useLiveTime(viewport.visible && !locked && !starting && summary.startMs !== undefined);
  const span = summary.startMs === undefined ? undefined : Math.max(0, now - summary.startMs);

  const title = starting ? "Queued" : span === undefined ? "Working" : `Working for ${formatSpan(span)}`;

  return (
    <View
      ref={viewport.ref}
      onLayout={viewport.onLayout}
      collapsable={false}
      style={{ flexShrink: 0, maxWidth: "100%" }}
    >
      <LiveText
        visible={viewport.visible}
        containerStyle={{ flexShrink: 0, maxWidth: "100%" }}
        style={[styles.body, { fontFamily: font.medium, fontVariant: ["tabular-nums"] }]}
      >
        {locked ? "Working while locked" : title}
      </LiveText>
    </View>
  );
}

/**
 * The stable "Working for …" / "Worked for …" header of a segment's work (web: WorkFold): the time, what it is doing
 * or what it did, how much still runs, and a rule to the edge. The header keeps its place when it opens.
 */
export function WorkFold({
  summary,
  starting,
  locked,
  open,
  onToggle,
}: {
  summary: WorkSummary;
  starting: boolean;
  locked: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const c = useColors();
  const sky = useTone("sky").text;
  const { header, toggle } = useAnchoredToggle();
  const span = summary.spanMs;

  const label = starting
    ? "Queued"
    : summary.live
      ? span === undefined
        ? "Working"
        : "Working for"
      : summary.spanMs === undefined
        ? "Work"
        : "Worked for";

  const title = `${label}${!starting && span !== undefined ? ` ${formatSpan(span)}` : ""}`;
  const empty = !summary.live && summary.size === 0;
  const hint = useSettled(summary.hint, WORK_HINT_SETTLE_MS);
  const detail = summary.live && !starting ? hint : summary.counts;

  const thinking = useBriefLine(
    summary.live && !locked && !starting && summary.startMs !== undefined && detail === "Thinking…"
      ? "thinking"
      : undefined,
    summary.startMs === undefined ? undefined : summary.startMs + thinkingDelay,
  );

  const content = (
    <View style={[styles.row, { flex: 1, minWidth: 0, alignItems: "flex-start" }]}>
      <View style={{ width: 16, height: 24, justifyContent: "center" }}>
        {!empty && <Chevron open={open} color={c.faint} />}
      </View>
      {summary.live ? (
        <View style={{ flexDirection: "row", flexShrink: 1, minWidth: 0 }}>
          <WorkingTitle summary={summary} starting={starting} locked={locked} />
          {!locked && detail ? (
            <Text numberOfLines={1} style={[styles.body, { flexShrink: 1, color: c.faint }]}>
              {`  ${thinking ?? detail}`}
            </Text>
          ) : null}
        </View>
      ) : (
        <Text numberOfLines={1} style={[styles.body, { flexShrink: 1, color: c.faint, fontVariant: ["tabular-nums"] }]}>
          <Text style={{ fontFamily: font.medium, color: c.muted }}>{title}</Text>
          {detail ? `  ${detail}` : null}
        </Text>
      )}
      {!summary.live && summary.running > 0 && (
        <View style={[styles.row, { gap: 6, flexShrink: 0, height: 24 }]}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: sky }} />
          <Text style={[styles.body, { color: sky }]}>{summary.running} still running</Text>
        </View>
      )}
    </View>
  );

  return (
    <Animated.View ref={header} collapsable={false} style={[styles.row, { gap: 12 }]}>
      {empty ? (
        <View style={{ flexShrink: 1, paddingVertical: 10 }}>{content}</View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => toggle(onToggle)}
          style={{ flexShrink: 1, minHeight: 44, paddingVertical: 10 }}
        >
          {content}
        </Pressable>
      )}
      <Rule minWidth={16} />
    </Animated.View>
  );
}

/** A run of tools under its own header inside an open fold: "Read 1 file and ran 5 commands" (web: WorkGroup). */
export function WorkGroup({
  label,
  open,
  running,
  hint,
  icon,
  status,
  statusCount,
  onToggle,
}: {
  label: string;
  open: boolean;
  running: boolean;
  hint: string;
  icon: IconName;
  status: ItemStatus;
  statusCount: number;
  onToggle: () => void;
}) {
  const c = useColors();
  const { header, toggle } = useAnchoredToggle();

  const state =
    status === ItemStatus.DECLINED
      ? "declined"
      : status === ItemStatus.INTERRUPTED
        ? "interrupted"
        : status === ItemStatus.IN_PROGRESS
          ? "running"
          : "";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${state ? `${label}, ${statusCount} ${state}` : label}${running && !open ? `, ${hint}` : ""}`}
      accessibilityState={{ expanded: open }}
      onPress={() => toggle(onToggle)}
      style={activityHeader.compactTarget}
    >
      {({ pressed }) => (
        <Animated.View
          ref={header}
          collapsable={false}
          style={[
            styles.row,
            activityHeader.compactRow,
            open && activityHeader.open,
            pressed && { backgroundColor: c.pressed },
          ]}
        >
          <Chevron open={open} size={compactActivityIconSize} color={c.faint} />
          <Icon name={icon} size={compactActivityIconSize} color={c.icon} />
          {running ? (
            <LiveText containerStyle={{ flex: 1, minWidth: 0 }} style={activityHeader.title}>
              {label}
            </LiveText>
          ) : (
            <Text numberOfLines={1} style={[activityHeader.title, { flex: 1, minWidth: 0, color: c.soft }]}>
              {label}
            </Text>
          )}
          {running && !open && (
            <Text numberOfLines={1} style={[activityHeader.title, { flex: 1, minWidth: 0, color: c.faint }]}>
              {hint}
            </Text>
          )}
          <View style={{ width: 40, alignItems: "flex-end", flexShrink: 0 }}>
            <ItemStatusIcon status={status} count={statusCount} />
          </View>
        </Animated.View>
      )}
    </Pressable>
  );
}
