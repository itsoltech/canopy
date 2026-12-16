import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardFrame } from "../../ui/KeyboardWindow";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

/** Keep the return bar outside keyboard movement and all remote gesture responders. */
export function PreviewLayout({ children }: { children: ReactNode }) {
  const keyboard = useKeyboardFrame();
  const { bottom } = useSafeAreaInsets();
  const style = useAnimatedStyle(() => ({ paddingBottom: Math.max(0, -keyboard.height.get() - bottom) }));

  return <Animated.View style={[{ flex: 1, minHeight: 0 }, style]}>{children}</Animated.View>;
}
