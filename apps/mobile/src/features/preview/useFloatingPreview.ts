import { useState } from "react";
import { usePanGesture, usePinchGesture, useSimultaneousGestures } from "react-native-gesture-handler";
import {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { useKeyboardFrame, keyboardLift } from "../../ui/KeyboardWindow";
import { useContentStyleInsets } from "../../ui/ScreenFrame";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";

const clamp = (n: number) => {
  "worklet";

  return Math.max(0, Math.min(1, n));
};

export const headerHeight = 48;

// Position is a fraction of the remaining space. Keep the chosen edge when the pane or keyboard changes.
export function useFloatingPreview(reserve: number, portrait: boolean, minimized: boolean) {
  const { top, bottom, left, right } = useContentStyleInsets();
  const keyboard = useKeyboardFrame();
  const reduced = useReducedMotion();
  const bounds = useSharedValue({ width: 0, height: 0 });
  const position = useSharedValue({ x: 1, y: 0 });
  const size = useSharedValue(0.35);
  const initial = useSharedValue(0);
  const [large, setLarge] = useState(false);
  const [fits, setFits] = useState(false);

  const frame = useDerivedValue(() => {
    const area = bounds.get();
    const available = area.height - keyboardLift(keyboard, bottom);
    const minimum = 228;
    const maximum = Math.min(area.width, 620);
    const width = Math.min(maximum, minimized ? 186 : minimum + (maximum - minimum) * size.get());
    const body = minimized ? 0 : width * (portrait ? 1.15 : 0.6);
    const height = Math.min(Math.max(0, available), headerHeight + body);

    return { width, height, dx: area.width - width, dy: Math.max(0, available - height), minimum, maximum };
  });

  useAnimatedReaction(
    () => frame.get().height >= headerHeight + 72 && frame.get().width >= 148,
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setFits, next);
    },
  );

  useAnimatedReaction(
    () => size.get() > 0.7,
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setLarge, next);
    },
  );

  const placement = useAnimatedStyle(() => {
    const { width, height, dx, dy } = frame.get();
    const { x, y } = position.get();

    return {
      width,
      height,
      transform: [{ translateX: x * dx }, { translateY: y * dy }],
    };
  });

  const drag = usePanGesture({
    maxPointers: 1,
    minDistance: 5,
    onUpdate: ({ changeX, changeY, numberOfPointers }) => {
      "worklet";

      if (numberOfPointers !== 1) return;
      const { dx, dy } = frame.get();
      const { x, y } = position.get();
      position.set({ x: dx > 0 ? clamp(x + changeX / dx) : x, y: dy > 0 ? clamp(y + changeY / dy) : y });
    },
  });

  const pinch = usePinchGesture({
    enabled: !minimized,
    onActivate: () => {
      "worklet";
      initial.set(frame.get().width);
    },
    onUpdate: ({ scale }) => {
      "worklet";
      const { minimum, maximum } = frame.get();

      if (maximum > minimum) size.set(clamp((initial.get() * scale - minimum) / (maximum - minimum)));
    },
  });

  function resize(next: number) {
    "worklet";
    size.set(reduced ? next : withTiming(next, { duration: motion.quick, easing: smoothOut }));
  }

  return {
    gesture: useSimultaneousGestures(drag, pinch),
    bounds,
    inset: { top: top + 8, left: left + 8, right: right + 8, bottom: bottom + reserve + 8 },
    placement,
    large,
    fits,
    resize: () => scheduleOnUI(resize, large ? 0 : 1),
    move: () => position.set((value) => ({ x: value.x > 0.5 ? 0 : 1, y: value.y > 0.5 ? 0 : 1 })),
  };
}
