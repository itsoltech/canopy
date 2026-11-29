import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  LayoutAnimationConfig,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { maxSidebarWidth } from "@canopy/domain";
import { useDevicePreferences } from "../settings/device-preferences";
import { PaneInsets } from "../../ui/ScreenFrame";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { useColors } from "../../ui/theme";
import { VisibilityScope } from "../../ui/viewport";
import { AppSidebar } from "./AppSidebar";
import { SidebarResizeHandle } from "./SidebarResizeHandle";

// The compact sidebar footer still needs room for its actions and connection status.
const MIN_WIDTH = 260;

function useSidebarReveal(open: boolean, split: boolean) {
  const reduced = useReducedMotion();
  const wasSplit = useRef(split);
  const progress = useSharedValue(open ? 1 : 0);
  const [mounted, setMounted] = useState(open);

  if (open && !mounted) setMounted(true);

  useLayoutEffect(() => {
    const changedLayout = split !== wasSplit.current;
    wasSplit.current = split;

    if (reduced || changedLayout) {
      progress.set(open ? 1 : 0);

      if (!open) setMounted(false);

      return;
    }

    let current = true;

    const finishClose = () => {
      if (current) setMounted(false);
    };

    progress.set(
      withTiming(
        open ? 1 : 0,
        {
          duration: open ? motion.slow : motion.medium,
          easing: smoothOut,
          reduceMotion: ReduceMotion.Never,
        },
        (finished) => {
          if (finished && !open) scheduleOnRN(finishClose);
        },
      ),
    );

    return () => {
      current = false;
    };
  }, [open, split, progress, reduced]);

  return { progress, mounted };
}

/** Move the sidebar and conversation as one row. Only the fully open split needs a narrower conversation. */
export function SidebarLayout({ split, open, children }: { split: boolean; open: boolean; children: ReactNode }) {
  const c = useColors();
  const { left, right } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const device = useDevicePreferences();
  const max = Math.max(MIN_WIDTH, maxSidebarWidth(width - left - right));
  const defaultWidth = Math.round(Math.min(320, width * 0.36));
  const preferred = Math.max(MIN_WIDTH, Math.min(max, device.view.sidebarWidth || defaultWidth));
  const travel = split ? preferred : 0;
  const { progress, mounted } = useSidebarReveal(open, split);

  // Keep the conversation at its full reading width throughout the slide. Clip the excess at the window edge.
  const fullyOpen = useDerivedValue(() => progress.get() === 1);
  const room = useAnimatedStyle(() => ({ right: fullyOpen.get() ? 0 : -travel }));
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: (progress.get() - 1) * travel }] }));
  const panel = useAnimatedStyle(() => ({ opacity: progress.get() }));

  return (
    <View style={[styles.viewport, { backgroundColor: c.background }]}>
      <Animated.View style={[styles.panes, room, slide]}>
        {split && (
          <View style={{ width: left + preferred }}>
            {mounted && (
              <Animated.View
                pointerEvents={open ? "auto" : "none"}
                accessibilityElementsHidden={!open}
                importantForAccessibility={open ? "auto" : "no-hide-descendants"}
                style={[styles.panel, { backgroundColor: c.sidebar, borderRightColor: c.line }, panel]}
              >
                <PaneInsets.Provider value={{ left, right: 0 }}>
                  <LayoutAnimationConfig skipEntering skipExiting>
                    <VisibilityScope visible={open}>
                      <AppSidebar />
                    </VisibilityScope>
                  </LayoutAnimationConfig>
                </PaneInsets.Provider>
              </Animated.View>
            )}
          </View>
        )}
        <PaneInsets.Provider value={{ left: split ? 0 : left, right }}>
          <View style={styles.viewport}>{children}</View>
        </PaneInsets.Provider>
        {open && device.viewLoaded && max > MIN_WIDTH && (
          <SidebarResizeHandle
            key={max}
            leftInset={left}
            value={preferred}
            min={MIN_WIDTH}
            max={max}
            onResize={(sidebarWidth) => device.setView({ sidebarWidth })}
          />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1, overflow: "hidden" },
  panes: { position: "absolute", left: 0, top: 0, bottom: 0, flexDirection: "row" },
  panel: { flex: 1, overflow: "hidden", borderRightWidth: StyleSheet.hairlineWidth },
});
