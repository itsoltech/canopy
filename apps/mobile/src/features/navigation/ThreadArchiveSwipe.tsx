import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { ui } from "@canopy/contracts";
import { useThreadActions } from "../threads/useThreadActions";
import { Icon } from "../../ui/Icon";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { styles, useColors } from "../../ui/theme";

/**
 * A left swipe commits the same archive action as the sheet; short or cancelled swipes return to rest. A committed
 * swipe carries the row off and leaves it there: the gateway's update then removes the row, and its neighbours glide
 * into the gap (the list cell's layout transition). A failed request or a confirmation dialog brings it back.
 */
export function ThreadArchiveSwipe({ thread, children }: { thread: ui.Thread; children: ReactNode }) {
  const c = useColors();
  const actions = useThreadActions(thread);
  const latestActions = useRef(actions);
  latestActions.current = actions;
  const reduced = useReducedMotion();
  const offset = useSharedValue(0);
  const shown = useSharedValue(1);
  const width = useSharedValue(0);

  const foreground = useAnimatedStyle(() => ({
    // Cover the archive action only while the row slides over it.
    backgroundColor: offset.get() < 0 ? c.sidebar : "transparent",
    opacity: shown.get(),
    transform: [{ translateX: offset.get() }],
  }));

  const reveal = useAnimatedStyle(() => ({ opacity: shown.get() * Math.min(1, -offset.get() / 48) }));

  // The thread stayed in this list after its archive state changed (a filter keeps it): show it again.
  useEffect(() => {
    shown.set(1);
    offset.set(0);
  }, [actions.archived, offset, shown]);

  const reset = useCallback(() => {
    "worklet";
    shown.set(withTiming(1, { duration: motion.fast, easing: smoothOut }));
    offset.set(reduced ? 0 : withTiming(0, { duration: motion.quick, easing: smoothOut }));
  }, [offset, reduced, shown]);

  const commit = useCallback(() => {
    const pending = latestActions.current.commit("archive", { requireConfirmation: true });

    if (!pending) {
      reset();

      return;
    }

    // Close on `quick`; with reduced motion the row only fades where it is.
    shown.set(withTiming(0, { duration: motion.quick, easing: smoothOut }));

    if (!reduced) offset.set(withTiming(-Math.max(width.get(), 112), { duration: motion.quick, easing: smoothOut }));

    void pending.then((done) => {
      if (!done) reset();
    });
  }, [offset, reduced, reset, shown, width]);

  const swipe = usePanGesture({
    enabled: !actions.disabled && !actions.busy,
    activeOffsetX: -12,
    failOffsetX: 12,
    failOffsetY: [-8, 8],
    maxPointers: 1,
    onUpdate: ({ translationX }) => {
      "worklet";
      offset.set(Math.max(-112, Math.min(0, translationX)));
    },
    onDeactivate: ({ translationX, translationY, velocityX, canceled }) => {
      "worklet";

      if (!canceled && translationX <= -80 && -translationX > Math.abs(translationY) * 1.5 && velocityX <= 0) {
        scheduleOnRN(commit);
      } else {
        reset();
      }
    },
  });

  return (
    <GestureDetector gesture={swipe}>
      <View
        style={{ overflow: "hidden", borderRadius: 12 }}
        onLayout={(event) => width.set(event.nativeEvent.layout.width)}
      >
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              inset: 0,
              alignItems: "flex-end",
              justifyContent: "center",
              paddingHorizontal: 16,
              backgroundColor: c.inset,
            },
            reveal,
          ]}
        >
          <View style={[styles.row, { gap: 6 }]}>
            <Icon name={actions.archived ? "arrow-uturn-left" : "archive-box"} size={16} color={c.body} />
            <Text style={[styles.meta, { color: c.body }]}>{actions.archived ? "Unarchive" : "Archive"}</Text>
          </View>
        </Animated.View>
        <Animated.View style={foreground}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
