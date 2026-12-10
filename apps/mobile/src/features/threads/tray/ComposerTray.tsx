import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView } from "react-native";
import Animated, { useAnimatedReaction, useAnimatedStyle, useDerivedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useMotion, useTween } from "../../../ui/motion";
import { useColors } from "../../../ui/theme";
import { ComposerLayoutMotion } from "../../composer/ComposerCoverage";
import { TRAY_ROW } from "./TrayHeader";

/** Full-width card above the dock. Taller stacks scroll within their available space. */
export function ComposerTray({ children, visible }: { children: ReactNode; visible: boolean }) {
  const c = useColors();
  const { motion: layoutMotion, accessoryHeight, panelPresence, panelsHidden } = useContext(ComposerLayoutMotion) ?? {};
  const [present, setPresent] = useState(visible);
  const [contentHeight, setContentHeight] = useState(TRAY_ROW);
  const previous = useRef(children);
  const height = useTween(visible ? contentHeight + 2 : 0);
  const extent = useDerivedValue(() => height.get() * (panelPresence?.get() ?? 1));
  const shown = visible && !panelsHidden;

  if (visible && !present) setPresent(true);

  useLayoutEffect(() => {
    if (visible) previous.current = children;
  }, [children, visible]);

  useAnimatedReaction(
    () => height.get(),
    (next, last) => {
      if (!visible && next === 0 && last !== 0) scheduleOnRN(setPresent, false);
    },
  );

  useAnimatedReaction(
    () => extent.get(),
    (next, last) => {
      if (layoutMotion && next !== last) layoutMotion.set(layoutMotion.get() + 1);
    },
  );

  const shape = useAnimatedStyle(() => {
    const presence = panelPresence?.get() ?? 1;
    const size = extent.get();

    return {
      height: size,
      opacity: presence,
      borderWidth: Math.min(presence, size / 2),
      marginTop: accessoryHeight?.get() ? Math.min(8 * presence, size) : 0,
    };
  });

  if (!present) return null;

  return (
    <Animated.View
      pointerEvents={shown ? "auto" : "none"}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[
        {
          flexShrink: 1,
          minHeight: 0,
          backgroundColor: c.surface,
          borderRadius: 16,
          borderColor: c.rule,
          overflow: "hidden",
        },
        shape,
      ]}
    >
      <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="none"
        showsVerticalScrollIndicator={false}
        onContentSizeChange={
          visible
            ? (_width, next) => {
                if (next > 0) setContentHeight(next);
              }
            : undefined
        }
        style={{ flexGrow: 0, flexShrink: 1 }}
        contentContainerStyle={{ rowGap: 1, backgroundColor: c.line }}
      >
        {visible ? children : previous.current}
      </ScrollView>
    </Animated.View>
  );
}

/** Fill each panel so the tray draws dividers only between visible panels. */
export function TrayPanel({ children }: { children: ReactNode }) {
  const c = useColors();

  const { layout, rise } = useMotion();

  return (
    <Animated.View
      entering={rise.entering}
      exiting={rise.exiting}
      layout={layout}
      style={{ backgroundColor: c.surface }}
    >
      {children}
    </Animated.View>
  );
}
