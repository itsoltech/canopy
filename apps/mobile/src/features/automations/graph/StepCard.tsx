import { StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { isTrigger, type Step } from "@canopy/domain/automations";
import { icons, names } from "@canopy/domain/automation-editor";
import { stepSummary } from "@canopy/client-state/discovery/workflow-schedule";
import { useOverviewThread } from "../../../state/overview-threads";
import { Icon } from "../../../ui/Icon";
import { font, styles, useColors, useTypography, weightedFont } from "../../../ui/theme";
import { BRANCH_HEIGHT, WIDTH, type Box, type Camera, type Drag } from "./geometry";

export function StepCard({
  box,
  step,
  selected,
  active,
  camera,
  drag,
  onSelect,
}: {
  box: Box;
  step: Step;
  selected: boolean;
  active?: boolean;
  camera: SharedValue<Camera>;
  drag: Drag;
  onSelect: (id: string) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const thread = useOverviewThread("threadId" in step ? step.threadId : undefined);
  const title = names[step.kind];
  const detail = (thread?.title || stepSummary(step)).trim().replace(/\s+/g, " ");
  const color = isTrigger(step) ? c.warning : step.kind === "condition" ? c.agent : c.sky;

  const position = useAnimatedStyle(() => {
    const { x, y, scale } = camera.get();
    const moved = drag.get();
    const node = moved?.id === box.id ? moved : box;

    return {
      zIndex: moved?.id === box.id ? 1 : 0,
      transform: [{ translateX: x + node.x * scale }, { translateY: y + node.y * scale }, { scale }],
    };
  });

  return (
    <Animated.View
      accessible
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={[title, detail, active && "Included in preview"].filter(Boolean).join(". ")}
      accessibilityActions={[{ name: "activate", label: "Select step" }]}
      onAccessibilityTap={() => onSelect(box.id)}
      onAccessibilityAction={() => onSelect(box.id)}
      style={[
        card.root,
        {
          height: box.height,
          backgroundColor: c.surface,
          borderColor: selected || active ? c.action : c.line,
          opacity: active === false && !selected ? 0.55 : 1,
        },
        position,
      ]}
    >
      {(selected || active) && (
        <View
          style={[card.ring, { borderColor: c.action, backgroundColor: selected ? c.softAccent : "transparent" }]}
        />
      )}
      <View style={[styles.row, card.content]}>
        <Icon name={icons[step.kind]} size={20} color={color} />
        <View style={styles.fill}>
          <Text
            style={[type.chrome, weightedFont(type.chrome.fontFamily, "medium"), { color: c.text }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
          >
            {title}
          </Text>
          <Text style={[type.meta, { color: c.muted }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {detail}
          </Text>
        </View>
      </View>
      {active && (
        <View style={[card.check, { backgroundColor: c.surface }]}>
          <Icon name="check-circle" size={20} color={c.action} />
        </View>
      )}
      {step.kind === "condition" && (
        <View style={[card.branches, { borderColor: c.line }]}>
          <Text maxFontSizeMultiplier={1.2} style={[styles.meta, card.branch, { color: c.success }]}>
            Yes
          </Text>
          <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: c.line }} />
          <Text maxFontSizeMultiplier={1.2} style={[styles.meta, card.branch, { color: c.danger }]}>
            No
          </Text>
        </View>
      )}
    </Animated.View>
  );
}

const card = StyleSheet.create({
  root: {
    position: "absolute",
    left: 0,
    top: 0,
    transformOrigin: "left top",
    width: WIDTH,
    borderWidth: 1,
    borderRadius: 12,
  },
  ring: { ...StyleSheet.absoluteFill, borderRadius: 11, borderWidth: 1 },
  check: { position: "absolute", top: -9, right: -9, borderRadius: 10 },
  content: { flex: 1, paddingHorizontal: 12, gap: 10 },
  branches: { height: BRANCH_HEIGHT, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: "row" },
  branch: { flex: 1, textAlign: "center", alignSelf: "center", fontFamily: font.medium },
});
