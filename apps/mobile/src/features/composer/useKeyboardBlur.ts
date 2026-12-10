import { useCallback, useEffect, type RefObject } from "react";
import { Keyboard, Platform } from "react-native";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import { useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

/** Android can retain focus after IME dismissal. UIKit owns focus throughout an interactive drag. */
export function useKeyboardBlur(input: RefObject<{ blur(): void } | null>) {
  const shown = useSharedValue(false);

  const blur = useCallback(() => {
    if (Platform.OS === "android") input.current?.blur();
  }, [input]);

  useEffect(() => {
    const listener = Keyboard.addListener("keyboardDidHide", blur);

    return () => listener.remove();
  }, [blur]);

  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";

        if (event.height > 0) shown.set(true);
      },
      onEnd: (event) => {
        "worklet";

        if (event.height !== 0 || !shown.get()) return;
        shown.set(false);
        scheduleOnRN(blur);
      },
    },
    [shown, blur],
  );
}
