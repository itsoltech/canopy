import { useContext, useRef, useState, type ComponentRef } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import type { ui } from "@canopy/contracts";
import { AnchoredOverlay } from "../../../ui/AnchoredOverlay";
import { StatusDot } from "../../../ui/Badge";
import { raised } from "../../../ui/Button";
import { useMotion } from "../../../ui/motion";
import { styles, useColors } from "../../../ui/theme";
import { ComposerLayoutMotion } from "../../composer/ComposerCoverage";
import { WatchdogRow } from "../ThreadWatchdogs";
import { TrayChevron } from "./TrayHeader";

export function activeWatchdogs(snapshot: ui.ThreadSnapshot | undefined): ui.ProcessWatchdog[] {
  return (snapshot?.watchdogs ?? []).filter((w) => w.status === "active");
}

export function WatchdogsChip({
  watchdogs,
  threadId,
  disabled,
  noticeHeight,
}: {
  watchdogs: readonly ui.ProcessWatchdog[];
  threadId: string;
  disabled: boolean;
  noticeHeight: SharedValue<number>;
}) {
  const c = useColors();
  const { pop } = useMotion();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<ComponentRef<typeof View>>(null);
  const label = `${watchdogs.length} watching`;
  const { motion: layoutMotion, panelPresence, panelsHidden } = useContext(ComposerLayoutMotion) ?? {};
  const hidden = Boolean(panelsHidden);
  const height = useSharedValue(36);
  const extent = useDerivedValue(() => height.get() * (panelPresence?.get() ?? 1));

  useAnimatedReaction(
    () => extent.get(),
    (next, previous) => {
      if (layoutMotion && next !== previous) layoutMotion.set(layoutMotion.get() + 1);
    },
  );

  const shape = useAnimatedStyle(() => {
    const presence = panelPresence?.get() ?? 1;

    return {
      height: extent.get(),
      opacity: presence,
      overflow: presence === 1 ? "visible" : "hidden",
      marginTop: noticeHeight.get() > 0 ? 8 * presence : 0,
    };
  });

  if (open && (hidden || !watchdogs.length)) setOpen(false);

  if (!watchdogs.length) return null;

  return (
    <Animated.View
      pointerEvents={hidden ? "none" : "box-none"}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      style={shape}
    >
      <View
        onLayout={(event) => height.set(event.nativeEvent.layout.height)}
        style={{ position: "absolute", bottom: 0, left: 0, right: 0 }}
      >
        <AnchoredOverlay
          disclosure
          visible={open && !hidden}
          onClose={() => setOpen(false)}
          label="Active process watchdogs"
          triggerRef={triggerRef}
          anchor={
            <Animated.View entering={pop.entering} exiting={pop.exiting} style={{ alignSelf: "flex-start" }}>
              <Pressable
                ref={triggerRef}
                accessibilityRole="button"
                accessibilityLabel={`${label}. Show watchdogs`}
                hitSlop={4}
                onPress={() => setOpen(true)}
                style={({ pressed }) => [
                  styles.row,
                  {
                    minHeight: 36,
                    gap: 6,
                    paddingLeft: 10,
                    paddingRight: 10,
                    borderRadius: 18,
                    backgroundColor: pressed ? c.controlPressed : c.dark ? c.surface : c.control,
                  },
                  raised(c),
                ]}
              >
                <StatusDot tone="emerald" active />
                <Text numberOfLines={1} style={[styles.meta, { color: c.soft, fontVariant: ["tabular-nums"] }]}>
                  {label}
                </Text>
                <TrayChevron open={open} />
              </Pressable>
            </Animated.View>
          }
        >
          <View style={{ gap: 12 }}>
            {watchdogs.map((watchdog) => (
              <WatchdogRow key={watchdog.id} watchdog={watchdog} threadId={threadId} disabled={disabled} compact />
            ))}
          </View>
        </AnchoredOverlay>
      </View>
    </Animated.View>
  );
}
