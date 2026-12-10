import { useState } from "react";
import { useAnimatedReaction, useDerivedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useKeyboardFrame } from "../../ui/KeyboardWindow";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { useComposerMotion } from "./ComposerFold";

/** Keep optional panels away during editing and the full keyboard and delivery handoff. */
export function useComposerPanels() {
  const { focused, holding, compact, progress } = useComposerMotion();
  const keyboard = useKeyboardFrame();
  const reduced = useReducedMotion();
  const editing = Boolean(focused || holding);
  const [suppressed, setSuppressed] = useState(editing);

  const hidden = useDerivedValue(
    () => editing || keyboard.moving.get() || keyboard.height.get() < 0 || (Boolean(compact) && progress.get() > 0),
  );

  const presence = useDerivedValue<number>(() => {
    const next = hidden.get() ? 0 : 1;

    return reduced ? next : withTiming(next, { duration: motion.fast, easing: smoothOut });
  });

  useAnimatedReaction(
    () => hidden.get(),
    (next, previous) => {
      if (previous !== next) scheduleOnRN(setSuppressed, next);
    },
  );

  return { presence, hidden: editing || suppressed };
}
