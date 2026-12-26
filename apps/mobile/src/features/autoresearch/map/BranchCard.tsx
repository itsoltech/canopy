import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { change, missedLimit, originLabel, originName, outcome, score } from "@canopy/ui/autoresearch";
import { StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { Icon } from "../../../ui/Icon";
import { useColors, useTypography, weightedFont } from "../../../ui/theme";
import { useTone } from "../../../ui/tone";
import { reading, trialTitle, type Selection } from "../presentation";
import type { Branch, Layout } from "./layout";

export const FONT_LIMIT = 2;

interface Props {
  node: Branch;
  layout: Layout;
  trial: ResearchTrial;
  index: Selection["index"];
  run: ResearchRun;
  metric: string;
  selected: boolean;
  onPath: boolean;
  pressed: SharedValue<number | undefined>;
  overview: SharedValue<boolean>;
  onSelect: (index: number) => void;
}

function describe({ run, trial, index, metric }: Props) {
  const measured = run.config.mode === "measure";
  const question = !measured && !trial.index;
  const title = trialTitle(run, trial).trim().replace(/\s+/g, " ");
  const label = originName(run, trial.index);
  const status = outcome(run, trial);
  const verdict = !question && status.label !== label ? status.label : "";
  const count = question ? run.trials.length : (trial.sourceCount ?? trial.sources.length);
  const noun = question ? (count === 1 ? "hypothesis" : "hypotheses") : count === 1 ? "source" : "sources";
  const value = measured ? score(reading(trial, metric)) : `${count.toLocaleString()} ${noun}`;
  const parent = index.parent(trial.index);
  const delta = measured && change(reading(trial, metric), reading(parent, metric));
  const origin = originLabel(run, parent?.index);
  const comparison = delta && parent ? `${delta} vs ${parent.index ? "#" + parent.index : "baseline"}` : origin;
  const detail = trial.index ? comparison : measured ? metric : "";

  const description = [
    label,
    trial.index ? origin : "",
    trial.marked ? "Pinned" : "",
    verdict,
    measured ? `${metric} ${value}` : value,
    measured && missedLimit(run.config, trial),
    title,
  ]
    .filter(Boolean)
    .join(". ");

  return { label, title, value, verdict, tone: status.tone, description, detail, measured, question };
}

export function BranchCard(props: Props) {
  const { node, layout, selected, onPath, pressed, overview, onSelect } = props;
  const { index } = node;
  const { label, title, value, verdict, tone, description, detail, measured, question } = describe(props);
  const c = useColors();
  const type = useTypography();
  const status = useTone(tone);
  const { preview, wide } = layout;
  const ink = onPath ? c.accent : c.muted;
  const result = measured ? (wide ? type.body : type.chrome) : type.small;
  const heading = wide ? type.meta : type.caption;
  const icon = props.trial.marked ? "star" : selected ? "circle-dot" : index ? "git-branch" : "flag";
  const feedback = useAnimatedStyle(() => ({ opacity: pressed.get() === index ? 0.65 : 1 }));
  const marker = useAnimatedStyle(() => ({ opacity: overview.get() ? 1 : 0 }));

  const decision = !!verdict && (
    <Text
      style={[type.meta, weightedFont(type.meta.fontFamily, "medium"), { color: status.text, flexShrink: 1 }]}
      numberOfLines={1}
      maxFontSizeMultiplier={FONT_LIMIT}
    >
      {verdict}
    </Text>
  );

  return (
    <Animated.View
      accessible
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={description}
      accessibilityActions={[{ name: "activate", label: "Show details" }]}
      onAccessibilityTap={() => onSelect(index)}
      onAccessibilityAction={() => onSelect(index)}
      style={[
        s.card,
        wide ? s.wide : s.tile,
        {
          left: node.x,
          top: node.y,
          width: layout.cardWidth,
          height: layout.cardHeight,
          backgroundColor: c.surface,
          borderColor: onPath ? c.accent : c.line,
        },
        feedback,
      ]}
    >
      {selected && <View style={[s.selection, { borderColor: c.accent, backgroundColor: c.softAccent }]} />}
      <View style={[s.row, wide && s.spread]}>
        <View style={s.row}>
          {(wide || selected) && <Icon name={icon} size={16} color={ink} />}
          <Text
            numberOfLines={1}
            style={[heading, weightedFont(heading.fontFamily, "medium"), { color: ink, flexShrink: 1 }]}
            maxFontSizeMultiplier={FONT_LIMIT}
          >
            {question && !wide ? "Question" : label}
          </Text>
        </View>
        {wide && decision}
      </View>
      {preview > 0 && (
        <Text
          numberOfLines={preview}
          style={[type.small, !wide && s.centered, { color: c.text }]}
          maxFontSizeMultiplier={FONT_LIMIT}
        >
          {title}
        </Text>
      )}
      <View style={wide ? [s.row, s.spread] : s.stack}>
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={[result, weightedFont(result.fontFamily, "semibold"), s.value, { color: c.text }]}
          maxFontSizeMultiplier={FONT_LIMIT}
        >
          {value}
        </Text>
        {!!detail && (
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[type.caption, wide && s.detail, { color: c.muted }]}
            maxFontSizeMultiplier={FONT_LIMIT}
          >
            {detail}
          </Text>
        )}
      </View>
      {!wide && decision}
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[s.marker, { backgroundColor: selected ? c.action : c.surface }, marker]}
      >
        <Text
          maxFontSizeMultiplier={FONT_LIMIT}
          adjustsFontSizeToFit
          numberOfLines={1}
          style={[
            type.body,
            weightedFont(type.body.fontFamily, "semibold"),
            {
              color: selected ? c.onAccent : onPath ? c.accent : c.text,
              fontSize: type.body.fontSize * 3,
              lineHeight: type.body.lineHeight * 3,
            },
          ]}
        >
          {question ? "Q" : index}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  card: { position: "absolute", overflow: "hidden", borderWidth: 1, borderRadius: 12, justifyContent: "space-between" },
  tile: { paddingHorizontal: 8, paddingVertical: 5, justifyContent: "center", gap: 2, alignItems: "center" },
  wide: { padding: 12 },
  selection: { ...StyleSheet.absoluteFill, borderRadius: 11, borderWidth: 1.5 },
  row: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: "100%" },
  stack: { alignItems: "center", maxWidth: "100%" },
  marker: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  spread: { justifyContent: "space-between" },
  centered: { textAlign: "center" },
  value: { flexShrink: 1, fontVariant: ["tabular-nums"] },
  detail: { maxWidth: "50%", flexShrink: 1 },
});
