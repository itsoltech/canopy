import { memo, useCallback, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useColors } from "../../ui/theme";

const HANDLE = 48;
const PLAYER_HEIGHT = 176;

// Zoom controls, ruler with mix, one layer and the citation bar.
const EDITOR_HEIGHT = 48 + 84 + 48 + 48 + 2;

/** Keep each orientation's split across version changes within the viewer. */
export function usePreviewSplit() {
  const [ratios, setRatios] = useState<{ width?: number; height?: number }>({});

  return { ratios, setRatios };
}

interface Props {
  split: ReturnType<typeof usePreviewSplit>;
  aspect: number;
  notice: boolean;
  player: ReactNode;
  children: ReactNode;
}

function clamp(value: number, min: number, max: number) {
  "worklet";

  return Math.min(max, Math.max(min, Math.round(value)));
}

export function PreviewSplit({ split, aspect, notice, player, children }: Props) {
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const { ratios, setRatios } = split;
  const wide = width >= 520 && width > height;
  const playerWidth = width < 600 ? 216 : 248;
  const editorWidth = width < 600 ? 248 : 280;
  const axis = wide ? "width" : "height";
  const editor = EDITOR_HEIGHT + (notice ? 64 : 0);
  const minimum = editor + (wide ? 0 : PLAYER_HEIGHT);
  const adjustable = wide || Math.floor(height) > minimum + HANDLE;
  const available = (wide ? width : Math.max(height, minimum)) - (adjustable ? HANDLE : 0);
  const min = wide ? playerWidth : PLAYER_HEIGHT;
  const max = Math.floor(available - (wide ? editorWidth : editor));
  const initial = wide ? available / 2 : Math.min(available / 2, width / aspect + 92);
  const ratio = ratios[axis];
  const value = clamp(ratio ? available * ratio : initial, min, max);

  const resize = useCallback(
    (size: number) => {
      setRatios((current) => ({ ...current, [axis]: size / available }));
    },
    [axis, available, setRatios],
  );

  return (
    <ScrollView
      style={s.fill}
      onLayout={({ nativeEvent }) => setSize(nativeEvent.layout)}
      contentContainerStyle={[{ height: Math.max(minimum, height) }, wide && s.horizontal]}
      contentInsetAdjustmentBehavior="never"
      scrollEnabled={height < minimum}
      nestedScrollEnabled
      bounces={false}
    >
      <View style={wide ? { width: value } : { height: value }}>{player}</View>
      {adjustable && <Divider key={axis} wide={wide} value={value} min={min} max={max} resize={resize} />}
      <View style={s.fill}>{children}</View>
    </ScrollView>
  );
}

interface DividerProps {
  wide: boolean;
  value: number;
  min: number;
  max: number;
  resize: (size: number) => void;
}

// Move just the guide on the UI thread, laying out the video and waveform once on release.
const Divider = memo(function Divider({ wide, value, min, max, resize }: DividerProps) {
  const c = useColors();
  const delta = useSharedValue(0);
  const dragging = useSharedValue(false);

  const drag = usePanGesture({
    maxPointers: 1,
    activeOffsetX: wide ? [-5, 5] : undefined,
    activeOffsetY: wide ? undefined : [-5, 5],
    failOffsetX: wide ? undefined : [-12, 12],
    failOffsetY: wide ? [-12, 12] : undefined,
    onActivate: () => {
      "worklet";
      dragging.set(true);
    },
    onUpdate: ({ translationX, translationY }) => {
      "worklet";
      delta.set(clamp(value + (wide ? translationX : translationY), min, max) - value);
    },
    onDeactivate: ({ canceled, translationX, translationY }) => {
      "worklet";
      dragging.set(false);
      delta.set(0);
      const next = clamp(value + (wide ? translationX : translationY), min, max);

      if (!canceled && next !== value) scheduleOnRN(resize, next);
    },
  });

  const reset = useTapGesture({
    numberOfTaps: 2,
    maxDistance: 5,
    onActivate: () => {
      "worklet";
      scheduleOnRN(resize, 0);
    },
  });

  const gesture = useCompetingGestures(drag, reset);

  const guide = useAnimatedStyle(() => ({
    opacity: dragging.get() ? 1 : 0,
    transform: wide ? [{ translateX: delta.get() }] : [{ translateY: delta.get() }],
  }));

  const grip = useAnimatedStyle(() => ({ backgroundColor: dragging.get() ? c.accent : c.muted }));

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Resize preview"
        accessibilityValue={{ min, max, now: value }}
        accessibilityActions={[
          { name: "increment" },
          { name: "decrement" },
          { name: "reset", label: "Restore default size" },
        ]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          if (actionName === "reset") resize(0);
          else if (actionName === "increment" || actionName === "decrement") {
            const next = clamp(value + (actionName === "increment" ? 16 : -16), min, max);

            if (next !== value) resize(next);
          }
        }}
        style={[s.divider, wide ? { width: HANDLE } : { height: HANDLE }]}
      >
        <View style={[wide ? s.verticalLine : s.horizontalLine, { backgroundColor: c.rule }]} />
        <Animated.View style={[s.grip, wide ? s.verticalGrip : s.horizontalGrip, grip]} />
        <Animated.View
          pointerEvents="none"
          style={[wide ? s.verticalLine : s.horizontalLine, { backgroundColor: c.accent }, guide]}
        />
      </View>
    </GestureDetector>
  );
});

const s = StyleSheet.create({
  fill: { flex: 1, minWidth: 0, minHeight: 0 },
  horizontal: { flexDirection: "row", direction: "ltr" },
  divider: { zIndex: 1, alignItems: "center", justifyContent: "center" },
  verticalLine: { position: "absolute", top: 0, bottom: 0, width: 2 },
  horizontalLine: { position: "absolute", left: 0, right: 0, height: 2 },
  grip: { borderRadius: 2 },
  verticalGrip: { width: 4, height: 36 },
  horizontalGrip: { width: 36, height: 4 },
});
