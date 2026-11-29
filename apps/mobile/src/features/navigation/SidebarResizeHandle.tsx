import { useLayoutEffect } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, type DerivedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useColors } from "../../ui/theme";

const TARGET_SIZE = 48;
const DRAG_THRESHOLD = 5;
const ACCESSIBILITY_STEP = 16;

export function SidebarResizeHandle({
  enabled,
  startInset,
  direction,
  value,
  min,
  max,
  onResize,
}: {
  enabled: DerivedValue<boolean>;
  startInset: number;
  direction: 1 | -1;
  value: number;
  min: number;
  max: number;
  /** Save a committed width, or 0 to restore the default. */
  onResize: (width: number) => void;
}) {
  const c = useColors();
  const preview = useSharedValue(value);
  const startWidth = useSharedValue(value);
  const dragging = useSharedValue(false);

  useLayoutEffect(() => {
    preview.set(value);
  }, [preview, value]);

  const clampWidth = (width: number) => {
    "worklet";

    return Math.min(max, Math.max(min, Math.round(width)));
  };

  const drag = usePanGesture({
    enabled,
    activeOffsetX: [-DRAG_THRESHOLD, DRAG_THRESHOLD],
    failOffsetY: [-12, 12],
    maxPointers: 1,
    onActivate: () => {
      "worklet";
      startWidth.set(preview.get());
      dragging.set(true);
    },
    onUpdate: ({ translationX }) => {
      "worklet";
      preview.set(clampWidth(startWidth.get() + direction * translationX));
    },
    onDeactivate: ({ canceled, translationX }) => {
      "worklet";
      dragging.set(false);

      const width = canceled ? value : clampWidth(startWidth.get() + direction * translationX);
      preview.set(width);

      if (!canceled && width !== startWidth.get()) scheduleOnRN(onResize, width);
    },
  });

  const reset = useTapGesture({
    enabled,
    numberOfTaps: 2,
    maxDistance: DRAG_THRESHOLD,
    onActivate: () => {
      "worklet";
      scheduleOnRN(onResize, 0);
    },
  });

  const gesture = useCompetingGestures(drag, reset);

  const target = useAnimatedStyle(() => ({
    opacity: enabled.get() ? 1 : 0,
    transform: [{ translateX: direction * preview.get() }],
  }));

  const guide = useAnimatedStyle(() => ({ opacity: dragging.get() ? 1 : 0 }));
  const grip = useAnimatedStyle(() => ({ backgroundColor: dragging.get() ? c.accent : c.muted }));

  return (
    <Animated.View pointerEvents="box-none" style={[styles.target, { start: startInset - TARGET_SIZE / 2 }, target]}>
      <Animated.View pointerEvents="none" style={[styles.guide, { backgroundColor: c.accent }, guide]} />
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Resize sidebar"
          accessibilityValue={{ min, max, now: value }}
          accessibilityActions={[
            { name: "increment" },
            { name: "decrement" },
            { name: "reset", label: "Restore default width" },
          ]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (actionName === "reset") onResize(0);
            else if (actionName === "increment" || actionName === "decrement") {
              const next = clampWidth(value + (actionName === "increment" ? ACCESSIBILITY_STEP : -ACCESSIBILITY_STEP));

              if (next !== value) onResize(next);
            }
          }}
          style={styles.touchArea}
        >
          <Animated.View pointerEvents="none" style={[styles.grip, grip]} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  target: {
    position: "absolute",
    zIndex: 1,
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    width: TARGET_SIZE,
  },
  guide: { position: "absolute", top: 0, bottom: 0, width: 2 },
  touchArea: { width: TARGET_SIZE, height: TARGET_SIZE, alignItems: "center", justifyContent: "center" },
  grip: { width: 4, height: 28, borderRadius: 2 },
});
