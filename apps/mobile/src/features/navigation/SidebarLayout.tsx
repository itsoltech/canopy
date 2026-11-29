import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { I18nManager, StyleSheet, View } from "react-native";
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
export function SidebarLayout({
  split,
  open,
  width,
  children,
}: {
  split: boolean;
  open: boolean;
  width: number;
  children: ReactNode;
}) {
  const c = useColors();
  const { left, right } = useSafeAreaInsets();
  const rtl = I18nManager.isRTL;
  const direction = rtl ? -1 : 1;
  const startInset = rtl ? right : left;
  const device = useDevicePreferences();
  const max = Math.max(MIN_WIDTH, maxSidebarWidth(width - left - right));
  const defaultWidth = Math.round(Math.min(320, width * 0.36));
  const preferred = Math.max(MIN_WIDTH, Math.min(max, device.view.sidebarWidth || defaultWidth));
  const travel = split ? preferred : 0;
  const columnWidth = split ? startInset + preferred : 0;
  const { progress, mounted } = useSidebarReveal(open, split);

  // Give the conversation its full width throughout the slide. Apply the window and column widths together on rotation.
  const fullyOpen = useDerivedValue(() => progress.get() === 1);
  const room = useAnimatedStyle(() => ({ width: width + (fullyOpen.get() ? 0 : travel), paddingStart: columnWidth }));
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: (progress.get() - 1) * travel * direction }] }));
  const panel = useAnimatedStyle(() => ({ opacity: progress.get() }));

  return (
    <View style={[styles.viewport, { backgroundColor: c.background }]}>
      <Animated.View style={[styles.panes, room, slide]}>
        {split && mounted && (
          <Animated.View
            pointerEvents={open ? "auto" : "none"}
            accessibilityElementsHidden={!open}
            importantForAccessibility={open ? "auto" : "no-hide-descendants"}
            style={[styles.panel, { width: columnWidth, backgroundColor: c.sidebar, borderEndColor: c.line }, panel]}
          >
            <PaneInsets.Provider value={{ left: rtl ? 0 : left, right: rtl ? right : 0 }}>
              <LayoutAnimationConfig skipEntering skipExiting>
                <VisibilityScope visible={open}>
                  <AppSidebar />
                </VisibilityScope>
              </LayoutAnimationConfig>
            </PaneInsets.Provider>
          </Animated.View>
        )}
        <PaneInsets.Provider value={{ left: split && !rtl ? 0 : left, right: split && rtl ? 0 : right }}>
          <View style={styles.viewport}>{children}</View>
        </PaneInsets.Provider>
        {open && device.viewLoaded && max > MIN_WIDTH && (
          <SidebarResizeHandle
            key={max}
            enabled={fullyOpen}
            startInset={startInset}
            direction={direction}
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
  panes: { position: "absolute", start: 0, top: 0, bottom: 0, flexDirection: "row" },
  panel: {
    position: "absolute",
    start: 0,
    top: 0,
    bottom: 0,
    overflow: "hidden",
    borderEndWidth: StyleSheet.hairlineWidth,
  },
});
