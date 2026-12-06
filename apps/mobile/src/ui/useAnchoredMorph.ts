import { useEffect } from "react";
import { cancelAnimation, Easing, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { motion, smoothOut, useReducedMotion } from "./motion";

// The shared web popover's --ease-spring.
const openEase = Easing.bezierFn(0.34, 1.25, 0.64, 1);

/** Wait for both boxes before opening. Reversals continue from the current geometry. */
export function useAnchoredMorph(
  open: boolean,
  present: boolean,
  positioned: boolean,
  finish: (opened: boolean) => void,
) {
  const progress = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!present || (open && !positioned)) return;
    progress.set(
      withTiming(
        open ? 1 : 0,
        {
          duration: reduced ? 0 : open ? motion.fast : motion.quick,
          easing: open ? openEase : smoothOut,
        },
        (done) => {
          if (done) scheduleOnRN(finish, open);
        },
      ),
    );

    return () => cancelAnimation(progress);
  }, [open, present, positioned, reduced, progress, finish]);

  return progress;
}
