import { useLayoutEffect, useMemo } from "react";
import { KeyboardController } from "react-native-keyboard-controller";
import { cancelAnimation, useSharedValue, withSpring, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useKeyboardFrame } from "./KeyboardWindow";
import { sheetSpring, useReducedMotion } from "./motion";
import { sheetDragDistance, sheetDragOffset, shouldDismissSheet } from "./sheet-gesture";

const dismissKeyboard = () => {
  void KeyboardController.dismiss();
};

export interface SheetDragController {
  enabled: boolean;
  start: () => void;
  move: (dy: number) => void;
  finish: (dy: number, vy: number, cancelled: boolean) => void;
}

/** UI-thread drag callbacks consumed by each SheetDragArea's RNGH pan gesture. */
export function useSheetGesture(
  progress: SharedValue<number>,
  velocity: SharedValue<number>,
  travel: SharedValue<number>,
  height: SharedValue<number>,
  visible: boolean,
  onClose: () => void,
  offset: SharedValue<number>,
  twoStops = false,
): SheetDragController {
  const reduced = useReducedMotion();
  const keyboard = useKeyboardFrame();
  const origin = useSharedValue(0);
  const keyboardOnly = useSharedValue(false);
  const enabled = useSharedValue(visible);

  useLayoutEffect(() => {
    enabled.set(visible);

    if (visible) offset.set(0);
  }, [enabled, visible, offset]);

  return useMemo(() => {
    const start = () => {
      "worklet";

      if (!enabled.get()) return;
      keyboardOnly.set(keyboard.height.get() < 0);

      if (keyboardOnly.get()) {
        scheduleOnRN(dismissKeyboard);

        return;
      }

      cancelAnimation(progress);
      cancelAnimation(offset);

      const distance = offset.get() + (1 - progress.get()) * travel.get();
      origin.set(sheetDragDistance(distance, height.get()));
      offset.set(distance);
      progress.set(1);
    };

    const move = (dy: number) => {
      "worklet";

      if (enabled.get() && !keyboardOnly.get()) offset.set(sheetDragOffset(origin.get() + dy, height.get()));
    };

    const finish = (dy: number, vy: number, cancelled: boolean) => {
      "worklet";

      if (!enabled.get() || keyboardOnly.get()) return;
      const distance = sheetDragOffset(origin.get() + dy, height.get());
      offset.set(distance);

      const dismiss = twoStops
        ? distance > height.get() * 0.65 && vy > -300
        : shouldDismissSheet(distance, height.get(), vy);

      if (!cancelled && dismiss) {
        // Exit takes over at the exact released position; the resting offset must not be applied twice.
        progress.set(1 - distance / travel.get());
        offset.set(0);
        velocity.set(-vy / travel.get());
        scheduleOnRN(onClose);
      } else {
        const target = twoStops && distance + (cancelled ? 0 : vy * 0.15) > height.get() * 0.2 ? height.get() * 0.4 : 0;
        offset.set(reduced ? target : withSpring(target, { ...sheetSpring, velocity: cancelled ? 0 : vy }));
      }
    };

    return { enabled: visible, start, move, finish };
  }, [
    progress,
    velocity,
    travel,
    height,
    visible,
    onClose,
    reduced,
    keyboard.height,
    origin,
    keyboardOnly,
    enabled,
    offset,
    twoStops,
  ]);
}
