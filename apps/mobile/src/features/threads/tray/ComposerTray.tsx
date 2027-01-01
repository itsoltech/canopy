import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import Animated, { useAnimatedReaction, useAnimatedStyle, useDerivedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useMotion, useTween } from "../../../ui/motion";
import { useColors } from "../../../ui/theme";
import { ComposerLayoutMotion } from "../../composer/ComposerCoverage";
import { useComposerMotion } from "../../composer/ComposerFold";
import { TRAY_ROW } from "./TrayHeader";

/** Full-width card above the dock. Taller stacks scroll within their available space. */
export function ComposerTray({
  pinned,
  children,
  hasPanels,
}: {
  /** The goal stays reachable while typing. The other panels stay mounted with their drafts. */
  pinned: ReactNode;
  children: ReactNode;
  hasPanels: boolean;
}) {
  const c = useColors();
  const { holding } = useComposerMotion();

  const {
    motion: layoutMotion,
    accessoryHeight,
    panelPresence,
    panelsHidden,
    suggestionsOpen,
  } = useContext(ComposerLayoutMotion) ?? {};

  const keepPinned = Boolean(pinned) && !holding && !suggestionsOpen;
  const visible = Boolean(pinned) || hasPanels;
  const shown = visible && (keepPinned || !panelsHidden);
  const [present, setPresent] = useState(visible);
  const [pinnedHeight, setPinnedHeight] = useState(TRAY_ROW);
  const [panelsHeight, setPanelsHeight] = useState(TRAY_ROW);
  const contentHeight = (pinned ? pinnedHeight : 0) + (hasPanels ? panelsHeight : 0);
  const height = useTween(visible ? contentHeight + 2 : 0);

  // Measure only natural content. The keyboard controls both the visible card and its scroll range.
  const extent = useDerivedValue(() => {
    const full = height.get();
    const fixed = keepPinned ? Math.min(full, pinnedHeight + 2) : 0;

    return fixed + (full - fixed) * (panelPresence?.get() ?? 1);
  });

  const fold = useAnimatedStyle(() => {
    const progress = keepPinned ? (panelPresence?.get() ?? 1) : 1;

    return { height: panelsHeight * progress, opacity: progress };
  });

  const contents = (
    <>
      {pinned && <View onLayout={(event) => setPinnedHeight(event.nativeEvent.layout.height)}>{pinned}</View>}
      <Animated.View
        pointerEvents={panelsHidden ? "none" : "auto"}
        accessibilityElementsHidden={panelsHidden}
        importantForAccessibility={panelsHidden ? "no-hide-descendants" : "auto"}
        style={[{ overflow: "hidden" }, fold]}
      >
        <View
          onLayout={(event) => setPanelsHeight(event.nativeEvent.layout.height)}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            rowGap: 1,
            paddingTop: pinned && hasPanels ? 1 : 0,
            backgroundColor: c.line,
          }}
        >
          {children}
        </View>
      </Animated.View>
    </>
  );

  const previous = useRef(contents);

  if (visible && !present) setPresent(true);

  useLayoutEffect(() => {
    if (visible) previous.current = contents;
  }, [contents, visible]);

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
    const opacity = keepPinned ? 1 : (panelPresence?.get() ?? 1);
    const size = extent.get();

    return {
      height: size,
      opacity,
      borderWidth: Math.min(opacity, size / 2),
      marginTop: accessoryHeight?.get() ? Math.min(8 * opacity, size) : 0,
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
        style={{ flexGrow: 0, flexShrink: 1 }}
      >
        {visible ? contents : previous.current}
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
