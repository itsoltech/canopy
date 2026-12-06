import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { threadSyncLabel, threadSyncVisible } from "@canopy/domain/thread-sync-display";
import type { ui } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { useAppActive } from "../../ui/active";

/** Reuses the project mark's slot; brief checkpoint refreshes stay invisible and silent. */
export function ThreadSyncStatus({
  syncing,
  children,
  status,
  projectName,
}: {
  syncing: boolean;
  children: ReactNode;
  status?: ui.ThreadSyncStatus;
  projectName?: string;
}) {
  const [shown, setShown] = useState(false);
  const reduced = useReducedMotion();
  const active = useAppActive();
  const opacity = useSharedValue(0);
  const rotation = useSharedValue(0);
  const refreshing = syncing && !status?.reason;

  useEffect(() => {
    if (!refreshing) {
      setShown(false);

      return;
    }

    const reveal = setTimeout(() => setShown(true), motion.verySlow);
    const announce = setTimeout(() => AccessibilityInfo.announceForAccessibility("Syncing…"), motion.verySlow * 4);

    return () => {
      clearTimeout(reveal);
      clearTimeout(announce);
    };
  }, [refreshing]);

  const progress = status && threadSyncVisible(status) ? status : undefined;
  const visible = Boolean(progress) || (refreshing && shown);
  const spinning = visible && !progress?.reason;
  const label = visible ? (progress ? threadSyncLabel(progress) : "Syncing…") : projectName;

  useEffect(() => {
    opacity.set(
      withTiming(visible ? 1 : 0, {
        duration: motion.quick,
        easing: smoothOut,
        reduceMotion: ReduceMotion.Never,
      }),
    );
    cancelAnimation(rotation);

    if (reduced || !spinning) rotation.set(0);

    if (active && spinning && !reduced) {
      rotation.set(0);
      rotation.set(
        withRepeat(
          withTiming(360, {
            duration: motion.verySlow * 4,
            easing: Easing.linear,
            reduceMotion: ReduceMotion.Never,
          }),
          -1,
          false,
          undefined,
          ReduceMotion.Never,
        ),
      );
    }

    return () => cancelAnimation(rotation);
  }, [visible, spinning, reduced, active, opacity, rotation]);

  const markStyle = useAnimatedStyle(() => ({ opacity: 1 - opacity.get() }));

  const iconStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));

  return (
    <View
      accessible={Boolean(label)}
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ width: 18, height: 18 }}
    >
      <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={markStyle}>
        {children}
      </Animated.View>
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={[{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center" }, iconStyle]}
      >
        <Icon name={progress?.reason ? "exclamation-triangle" : "arrow-path"} />
      </Animated.View>
    </View>
  );
}
