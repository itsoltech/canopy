import { useState } from "react";
import { clamp, useAnimatedReaction, useDerivedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useKeyboardFrame } from "../../ui/KeyboardWindow";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { useComposerMotion } from "./ComposerFold";

/** Follow the visible keyboard, including interactive dismissal while UIKit still owns focus. */
export function useComposerPanels() {
  const { focused, holding } = useComposerMotion();
  const { height, progress } = useKeyboardFrame();
  const reduced = useReducedMotion();
  const editing = Boolean(focused || holding);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const presence = useSharedValue(editing ? 0 : 1);

  // iOS can announce a transition on resume even when the keyboard stays offscreen.
  const open = useDerivedValue(() => (height.get() < 0 ? clamp(progress.get(), 0, 1) : 0));

  useAnimatedReaction(
    () => open.get(),
    (next, previous) => {
      const visible = next > 0;
      const wasVisible = (previous ?? 0) > 0;

      if (visible !== wasVisible) scheduleOnRN(setKeyboardVisible, visible);

      if (reduced || (holding && visible)) {
        presence.set(editing || visible ? 0 : 1);

        return;
      }

      if (!holding && (visible || wasVisible)) {
        // Focus may already have started hiding the panels before the first opening frame.
        // On dismissal let the keyboard reveal them all the way through its last frame.
        const closing = next < (previous ?? 0);

        if (closing || 1 - next < presence.get()) presence.set(1 - next);

        return;
      }

      // Focus without a software keyboard, delivery and its picker have no native frames to follow.
      presence.set(withTiming(editing ? 0 : 1, { duration: motion.fast, easing: smoothOut }));
    },
    [open, presence, editing, holding, reduced],
  );

  return { presence, hidden: editing || keyboardVisible };
}
