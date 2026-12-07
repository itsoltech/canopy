import { useEffect } from "react";
import { withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";

/** The environment gives its space to the input while writing or handing off a delivery. */
export function useComposerWriting(
  intent: boolean,
  writing: SharedValue<number>,
  shifting: SharedValue<boolean>,
  settle: () => void,
) {
  const reduced = useReducedMotion();

  useEffect(() => {
    const next = intent ? 1 : 0;

    if (!shifting.get() && writing.get() === next) return;
    shifting.set(true);
    writing.set(
      withTiming(next, { duration: reduced ? 0 : motion.fast, easing: smoothOut }, (finished) => {
        if (!finished) return;
        shifting.set(false);
        scheduleOnRN(settle);
      }),
    );
  }, [intent, writing, shifting, reduced, settle]);
}
