import { createContext, useContext, useMemo, type ReactNode } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture, type PanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Icon } from "./Icon";
import { motion, smoothOut, useReducedMotion } from "./motion";
import { styles, useColors } from "./theme";

const TimeReveal = createContext<{ offset: SharedValue<number>; gutter: number } | null>(null);
const PeekGesture = createContext<PanGesture | undefined>(undefined);
const ReplyGesture = createContext<PanGesture | undefined>(undefined);

/** Code and tables claim horizontal drags before either surrounding message gesture. */
export function useMessageSwipeGestures() {
  const peek = useContext(PeekGesture);
  const reply = useContext(ReplyGesture);

  return useMemo(() => (peek && reply ? [peek, reply] : peek), [peek, reply]);
}

const FeedFrame = Platform.OS === "android" ? View : GestureHandlerRootView;
const activation = 14;
const verticalTolerance = 10;
const replyDistance = 60;

/** A single left drag reveals the times of all visible messages in this feed. */
export function MessageSwipeScope({ children }: { children: ReactNode }) {
  const offset = useSharedValue(0);
  const reduced = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const gutter = 70 * Math.max(1, fontScale);
  const reveal = useMemo(() => ({ offset, gutter }), [offset, gutter]);

  const peek = usePanGesture({
    activeOffsetX: -activation,
    failOffsetX: activation,
    failOffsetY: [-verticalTolerance, verticalTolerance],
    maxPointers: 1,
    onUpdate: ({ translationX }) => {
      "worklet";
      offset.set(Math.max(-gutter, Math.min(0, translationX)));
    },
    onDeactivate: () => {
      "worklet";
      offset.set(reduced ? 0 : withTiming(0, { duration: motion.quick, easing: smoothOut }));
    },
  });

  return (
    <TimeReveal.Provider value={reveal}>
      <FeedFrame style={styles.fill}>
        <PeekGesture.Provider value={peek}>
          <GestureDetector gesture={peek}>{children}</GestureDetector>
        </PeekGesture.Provider>
      </FeedFrame>
    </TimeReveal.Provider>
  );
}

interface MessageSwipeProps {
  children: ReactNode;
  time?: string | undefined;
  onReply?: (() => void) | undefined;
}

export function MessageSwipe({ children, time, onReply }: MessageSwipeProps) {
  const reveal = useContext(TimeReveal);
  const drag = useSharedValue(0);
  const reduced = useReducedMotion();
  const c = useColors();

  const reply = usePanGesture({
    enabled: Boolean(onReply),
    activeOffsetX: activation,
    failOffsetX: -activation,
    failOffsetY: [-verticalTolerance, verticalTolerance],
    maxPointers: 1,
    onUpdate: ({ translationX }) => {
      "worklet";
      drag.set(Math.max(0, Math.min(replyDistance + 12, translationX)));
    },
    onDeactivate: ({ translationX, canceled }) => {
      "worklet";
      drag.set(reduced ? 0 : withTiming(0, { duration: motion.quick, easing: smoothOut }));

      if (!canceled && translationX >= replyDistance && onReply) scheduleOnRN(onReply);
    },
  });

  const foreground = useAnimatedStyle(() => ({
    transform: [{ translateX: (reveal?.offset.get() ?? 0) + drag.get() }],
  }));

  const timeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: reveal ? reveal.gutter + reveal.offset.get() : 0 }],
  }));

  const replyStyle = useAnimatedStyle(() => ({
    opacity: drag.get() >= replyDistance ? 1 : (0.6 * drag.get()) / replyDistance,
  }));

  if (!reveal) return children;

  return (
    <GestureDetector gesture={reply}>
      <View style={s.row}>
        {onReply && (
          <Animated.View pointerEvents="none" style={[s.reply, replyStyle]}>
            <Icon name="arrow-uturn-left" color={c.muted} size={20} />
          </Animated.View>
        )}
        <ReplyGesture.Provider value={reply}>
          <Animated.View style={foreground}>{children}</Animated.View>
        </ReplyGesture.Provider>
        {time && (
          <View pointerEvents="none" accessible accessibilityLabel={time} style={s.time}>
            <Animated.Text style={[styles.meta, { color: c.muted, fontVariant: ["tabular-nums"] }, timeStyle]}>
              {time}
            </Animated.Text>
          </View>
        )}
      </View>
    </GestureDetector>
  );
}

const s = StyleSheet.create({
  row: { alignSelf: "stretch" },
  // The bubble can travel across the feed padding. Only the sliding clock needs a mask inside the row.
  time: { position: "absolute", right: 0, top: 0, bottom: 0, justifyContent: "center", overflow: "hidden" },
  reply: { position: "absolute", left: 8, top: 0, bottom: 0, justifyContent: "center" },
});
