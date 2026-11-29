import { useEffect, type ComponentProps } from "react";
import { BackHandler, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  interpolate,
  measure,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { AnchoredSurface } from "../../ui/AnchoredSurface";
import { useKeyboardFrame } from "../../ui/KeyboardWindow";
import { useAppActive } from "../../ui/active";
import { useReducedMotion } from "../../ui/motion";
import { useColors } from "../../ui/theme";

type SurfaceProps = ComponentProps<typeof AnchoredSurface>;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const empty = { x: 0, y: 0, width: 0, height: 0 };
const gutter = 8;
const panelWidth = 256;
const panelRadius = 26;

function sameBox(a: Box, b: Box) {
  "worklet";

  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Measure in the portal's own native window, including a moving keyboard, split pane or sheet. */
function useMorphBounds({ content: { anchor, maxHeight }, host, insets }: SurfaceProps) {
  const start = useSharedValue(empty);
  const viewport = useSharedValue({ width: 0, height: 0 });
  const bodyHeight = useSharedValue(0);
  const keyboard = useKeyboardFrame();
  const active = useAppActive();

  const frames = useFrameCallback(() => {
    const frame = measure(host);
    const pill = measure(anchor);

    if (!frame || !pill) return;
    const next = { x: pill.pageX - frame.pageX, y: pill.pageY - frame.pageY, width: pill.width, height: pill.height };

    if (!sameBox(next, start.get())) start.set(next);
    const previous = viewport.get();

    if (previous.width !== frame.width || previous.height !== frame.height)
      viewport.set({ width: frame.width, height: frame.height });
  }, false);

  useEffect(() => {
    frames.setActive(active);

    return () => frames.setActive(false);
  }, [active, frames]);

  const end = useDerivedValue(() => {
    const origin = start.get();
    const frame = viewport.get();
    const left = insets.left + gutter;
    const right = frame.width - insets.right - gutter;
    const top = insets.top + gutter;
    const bottom = frame.height - Math.max(insets.bottom, -keyboard.height.get()) - gutter;
    const width = Math.min(panelWidth, Math.max(0, right - left));
    const height = Math.min(bodyHeight.get(), maxHeight, Math.max(0, bottom - top));

    const above = origin.y - gutter - top;
    const below = bottom - origin.y - origin.height - gutter;
    const y = above >= height || above >= below ? origin.y - gutter - height : origin.y + origin.height + gutter;

    return {
      x: Math.max(left, Math.min(origin.x, right - width)),
      y: Math.max(top, Math.min(y, bottom - height)),
      width,
      height,
    };
  });

  return { start, end, bodyHeight };
}

/** One clipped surface interpolates both boxes and radii. Its children lay out once at the destination width. */
export function EffortMorphSurface({
  open,
  progress,
  didPosition,
  ...props
}: SurfaceProps & { open: boolean; progress: SharedValue<number>; didPosition: () => void }) {
  const c = useColors();
  const { content } = props;
  const { start, end, bodyHeight } = useMorphBounds(props);
  const reduced = useReducedMotion();

  useAnimatedReaction(
    () => start.get().width > 0 && end.get().height > 0,
    (ready, previous) => {
      if (ready && !previous) scheduleOnRN(didPosition);
    },
  );

  const surface = useAnimatedStyle(() => {
    const from = start.get();
    const to = end.get();
    const t = reduced ? 1 : progress.get();

    return {
      left: from.x + (to.x - from.x) * t,
      top: from.y + (to.y - from.y) * t,
      width: from.width + (to.width - from.width) * t,
      height: from.height + (to.height - from.height) * t,
      borderRadius: 6 + (panelRadius - 6) * t,
      opacity: interpolate(progress.get(), [0, 0.22], [0, 1], "clamp"),
    };
  });

  const body = useAnimatedStyle(() => ({
    width: end.get().width,
    height: end.get().height,
    opacity: interpolate(progress.get(), [0.3, 1], [0, 1], "clamp"),
  }));

  const close = content.onClose;
  useEffect(() => {
    if (!open) return;

    const back = BackHandler.addEventListener("hardwareBackPress", () => close() !== false);

    return () => back.remove();
  }, [open, close]);

  return (
    <View
      style={StyleSheet.absoluteFill}
      accessibilityViewIsModal={content.modal}
      onAccessibilityEscape={close}
      pointerEvents={open ? "auto" : "none"}
    >
      <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFill} />
      <Animated.View
        style={[
          {
            position: "absolute",
            overflow: "hidden",
            backgroundColor: c.overlay,
            borderColor: c.line,
            borderWidth: StyleSheet.hairlineWidth,
            boxShadow: "0px 4px 16px #00000026",
          },
          surface,
        ]}
      >
        <Animated.ScrollView
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="none"
          bounces={false}
          style={[{ position: "absolute", top: 0, left: 0 }, body]}
          onContentSizeChange={(_width, height) => bodyHeight.set(height)}
        >
          {content.children}
        </Animated.ScrollView>
      </Animated.View>
    </View>
  );
}
