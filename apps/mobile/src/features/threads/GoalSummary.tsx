import { StyleSheet, Text, View } from "react-native";
import type { Provider, ui } from "@canopy/contracts";
import { goalStats, type goalHeading, goalNotes } from "@canopy/client-state/goal-display";
import { Icon } from "../../ui/Icon";
import { Swap } from "../../ui/MotionViews";
import { ProgressBar } from "../../ui/ProgressBar";
import { font, styles, useColors } from "../../ui/theme";
import { useTone } from "../../ui/tone";

/** The tray and the popover announce the same state, including commands awaiting confirmation. */
export function GoalHeading({
  heading,
  preview,
  elapsed,
  header,
}: {
  heading: ReturnType<typeof goalHeading>;
  preview?: string;
  elapsed?: string;
  header?: boolean;
}) {
  const c = useColors();
  const tone = useTone(heading.tone);

  return (
    <View style={[styles.row, layout.heading, elapsed && layout.timed]}>
      <Swap value={heading.label} style={[styles.row, { gap: 6, flexShrink: 1 }]}>
        <Icon name={heading.icon} color={tone.text} />
        <Text
          accessibilityRole={header ? "header" : undefined}
          accessibilityLiveRegion="polite"
          style={[styles.meta, { color: tone.text, fontFamily: font.medium, flexShrink: 1 }]}
        >
          {heading.label}
        </Text>
      </Swap>
      {preview ? (
        <Text numberOfLines={1} style={[styles.meta, { flex: 1, color: c.strong }]}>
          {preview}
        </Text>
      ) : null}
      {elapsed ? (
        <View style={[styles.row, { gap: 4, maxWidth: "100%" }]}>
          <Icon name="clock" size={14} color={c.muted} />
          <Text style={[layout.stat, { color: c.muted, flexShrink: 1 }]}>{elapsed}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function GoalNotices({ notes, compact = false }: { notes: ReturnType<typeof goalNotes>; compact?: boolean }) {
  const c = useColors();
  const lines = compact ? 2 : undefined;

  if (!notes.problem && !notes.reason) return null;

  return (
    <View style={compact ? layout.preview : { gap: 8 }}>
      {notes.problem ? (
        <Text
          accessibilityRole="alert"
          selectable={!compact}
          numberOfLines={lines}
          style={[styles.meta, { color: c.danger }]}
        >
          {notes.problem}
        </Text>
      ) : null}
      {notes.reason ? (
        <Text selectable={!compact} numberOfLines={lines} style={[styles.meta, { color: c.muted }]}>
          {notes.reason}
        </Text>
      ) : null}
    </View>
  );
}

export function GoalDescription({ goal, provider }: { goal: ui.Goal; provider: Provider }) {
  const c = useColors();
  const notes = goalNotes(goal);

  return (
    <View style={{ gap: 12, paddingHorizontal: 8, paddingTop: 4, paddingBottom: 8 }}>
      <GoalNotices notes={notes} />
      <Text selectable style={[styles.overlay, { color: c.text }]}>
        {goal.objective}
      </Text>
      {notes.check ? (
        <Text selectable style={[styles.overlayMeta, { color: c.muted }]}>
          <Text style={{ color: c.soft }}>Latest check: </Text>
          {notes.check}
        </Text>
      ) : null}
      <GoalStats goal={goal} provider={provider} />
    </View>
  );
}

function GoalStats({ goal, provider }: { goal: ui.Goal; provider: Provider }) {
  const c = useColors();
  const { author, iterations, tokens, share } = goalStats(goal, provider);
  const stat = [layout.stat, { color: c.muted }];

  return (
    <View style={[styles.row, layout.stats]}>
      <Text style={[stat, { flexGrow: 1 }]}>{author}</Text>
      {iterations ? <Text style={stat}>{iterations}</Text> : null}
      {tokens ? (
        <View style={{ maxWidth: "100%" }}>
          <Text style={stat}>{tokens}</Text>
          {share !== undefined ? (
            <ProgressBar
              label="Token budget used"
              done={goal.tokensUsed}
              total={goal.tokenBudget}
              tone={share >= 1 ? "amber" : "sky"}
              style={{ height: 2, backgroundColor: c.ring }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const layout = StyleSheet.create({
  heading: { flex: 1, minWidth: 0, justifyContent: "space-between", gap: 12 },
  timed: { flexWrap: "wrap", rowGap: 2, paddingVertical: 4 },
  preview: { paddingHorizontal: 12, paddingBottom: 8, gap: 4 },
  stats: { flexWrap: "wrap", columnGap: 16, rowGap: 4 },
  stat: { ...styles.overlayMeta, fontVariant: ["tabular-nums"] },
});
