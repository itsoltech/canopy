import { useCallback, useEffect, type ReactNode, type ComponentProps } from "react";
import { BackHandler, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, {
  interpolate,
  measure,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import type { AnchoredSurface } from "./AnchoredSurface";
import { useKeyboardFrame } from "./KeyboardWindow";
import { useAppActive } from "./active";
import { useReducedMotion } from "./motion";
import { MENU_GUTTER as gutter, WIDE_OVERLAY } from "./overlay-layout";
import { useColors } from "./theme";

type SurfaceProps = ComponentProps<typeof AnchoredSurface>;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const empty = { x: 0, y: 0, width: 0, height: 0 };

function sameBox(a: Box, b: Box) {
  "worklet";

  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Measure in the portal's own native window on layout, keyboard, and transition changes without idle vsync polling. */
function useMorphBounds(
  { content: { anchor, anchorLayout, maxHeight }, host, hostLayout, insets }: SurfaceProps,
  panelWidth: number,
  coverAnchor: boolean,
  open: boolean,
  progress: SharedValue<number>,
  list: boolean,
) {
  const start = useSharedValue(empty);
  const viewport = useSharedValue({ width: 0, height: 0 });
  const bodyHeight = useSharedValue(0);
  const footerHeight = useSharedValue(0);
  const keyboard = useKeyboardFrame();
  const active = useAppActive();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const fillWidth = windowWidth < WIDE_OVERLAY;

  const measureOnce = useCallback(
    (fallback = false) => {
      "worklet";
      const frame = measure(host);

      if (!frame || frame.width <= 0 || frame.height <= 0) return false;
      const pill = measure(anchor);

      const previous = viewport.get();

      if (previous.width !== frame.width || previous.height !== frame.height)
        viewport.set({ width: frame.width, height: frame.height });

      if (!pill || !pill.width || !pill.height) {
        // A conditional trigger can disappear while opening or finishing a deferred action.
        if (fallback && !start.get().width) start.set({ x: frame.width / 2, y: frame.height / 2, width: 1, height: 1 });

        return start.get().width > 0;
      }

      // Long-pressed messages can be much taller than the window.
      const y = Math.max(0, pill.pageY - frame.pageY);
      const height = Math.max(1, Math.min(frame.height, pill.pageY - frame.pageY + pill.height) - y);
      const next = { x: pill.pageX - frame.pageX, y, width: pill.width, height };

      if (!sameBox(next, start.get())) start.set(next);

      return true;
    },
    [host, anchor, start, viewport],
  );

  const syncWithRetry = useCallback(
    function retry(retries: number) {
      "worklet";

      if (measureOnce(retries === 0) || retries <= 0) return;
      requestAnimationFrame(() => retry(retries - 1));
    },
    [measureOnce],
  );

  useAnimatedReaction(
    () => {
      if (!active) return null;
      const t = progress.get();

      return [keyboard.height.get(), anchorLayout.get(), hostLayout?.get() ?? 0, t > 0 && t < 1 ? t : -1];
    },
    (inputs) => {
      if (!inputs) return;
      measureOnce();
    },
  );

  useEffect(() => {
    if (!active) return;
    scheduleOnUI(syncWithRetry, 8);
  }, [active, open, syncWithRetry, windowWidth, windowHeight, insets]);

  const end = useDerivedValue(() => {
    const origin = start.get();
    const frame = viewport.get();
    const left = insets.left + gutter;
    const right = frame.width - insets.right - gutter;
    const top = insets.top + gutter;
    const bottom = frame.height - Math.max(insets.bottom, -keyboard.height.get()) - gutter;
    const availableWidth = Math.max(0, right - left);
    const width = fillWidth ? availableWidth : Math.min(panelWidth, availableWidth);
    const available = Math.min(maxHeight, Math.max(0, bottom - top));
    // Keep model controls accessible even with a long list. On short screens they scroll independently.
    const footer = Math.min(footerHeight.get(), available * 0.55);
    // A virtualized list needs a bounded viewport independent of its current render window.
    const height = list ? available : Math.min(bodyHeight.get() + footer, available);

    const upperEdge = coverAnchor ? origin.y + origin.height : origin.y - gutter;
    const lowerEdge = coverAnchor ? origin.y : origin.y + origin.height + gutter;
    const above = upperEdge - top;
    const y = above >= height || above >= bottom - lowerEdge ? upperEdge - height : lowerEdge;

    return {
      x: fillWidth ? left : Math.max(left, Math.min(origin.x, right - width)),
      y: Math.max(top, Math.min(y, bottom - height)),
      width,
      height,
      footer,
      fillWidth,
    };
  });

  return { start, end, bodyHeight, footerHeight };
}

/** One clipped surface interpolates both boxes and radii. Its children lay out once at the destination width. */
export function AnchoredMorphSurface({
  open,
  progress,
  didPosition,
  width = 256,
  triggerRadius = 6,
  radius = 26,
  coverAnchor = false,
  dimBackdrop = false,
  list = false,
  footer,
  ...props
}: SurfaceProps & {
  open: boolean;
  progress: SharedValue<number>;
  didPosition: () => void;
  width?: number;
  triggerRadius?: number;
  radius?: number;
  coverAnchor?: boolean;
  dimBackdrop?: boolean;
  list?: boolean;
  footer?: ReactNode;
}) {
  const c = useColors();
  const { content } = props;
  const { start, end, bodyHeight, footerHeight } = useMorphBounds(props, width, coverAnchor, open, progress, list);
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
    // The opening spring can carry the far edge of a full-width menu off screen.
    const horizontal = to.fillWidth ? Math.min(t, 1) : t;

    return {
      left: from.x + (to.x - from.x) * horizontal,
      top: from.y + (to.y - from.y) * t,
      width: from.width + (to.width - from.width) * horizontal,
      height: from.height + (to.height - from.height) * t,
      borderRadius: triggerRadius + (radius - triggerRadius) * t,
      opacity: interpolate(progress.get(), [0, 0.22], [0, 1], "clamp"),
    };
  });

  const body = useAnimatedStyle(() => ({
    width: end.get().width,
    height: end.get().height,
    opacity: interpolate(progress.get(), [0.3, 1], [0, 1], "clamp"),
  }));

  const dim = useAnimatedStyle(() => ({ opacity: progress.get() * 0.45 }));
  const footerStyle = useAnimatedStyle(() => ({ height: end.get().footer, flexShrink: 0 }));
  useEffect(() => {
    if (!footer) footerHeight.set(0);
  }, [footer, footerHeight]);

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
      {dimBackdrop && (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }, dim]} />
      )}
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
        <Animated.View style={[{ position: "absolute", top: 0, left: 0 }, body]}>
          {list ? (
            content.children
          ) : (
            <Animated.ScrollView
              keyboardShouldPersistTaps="always"
              keyboardDismissMode="none"
              bounces={false}
              style={{ flex: 1 }}
              onContentSizeChange={(_width, height) => bodyHeight.set(height)}
            >
              {content.children}
            </Animated.ScrollView>
          )}
          {footer ? (
            <Animated.ScrollView
              keyboardShouldPersistTaps="always"
              keyboardDismissMode="none"
              bounces={false}
              style={[{ flexGrow: 0 }, footerStyle]}
              onContentSizeChange={(_width, height) => footerHeight.set(height)}
            >
              {footer}
            </Animated.ScrollView>
          ) : null}
        </Animated.View>
      </Animated.View>
    </View>
  );
}
