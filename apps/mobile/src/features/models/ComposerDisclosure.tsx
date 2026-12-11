import { useState, type ReactNode } from "react";
import Animated, { useAnimatedProps, useAnimatedStyle } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { iconStyle } from "@canopy/ui/icons";
import { inOut, motion, useTween } from "../../ui/motion";

const duration = (expanded: boolean) => (expanded ? motion.fast : motion.quick);
const AnimatedPath = Animated.createAnimatedComponent(Path);

export type ComposerPanel = "permission" | "speed";

/** Both panels share one viewport, so changing panels goes directly between their heights. */
export function ComposerDisclosure({
  panel,
  permissions,
  speed,
}: {
  panel: ComposerPanel | undefined;
  permissions: ReactNode;
  speed: ReactNode;
}) {
  const [permissionHeight, measurePermissions] = useState(0);
  const [speedHeight, measureSpeed] = useState(0);
  const target = panel === "permission" ? permissionHeight : panel === "speed" ? speedHeight : 0;
  const height = useTween(target, { duration: duration(Boolean(panel)), easing: inOut });
  const viewport = useAnimatedStyle(() => ({ height: height.get() }));

  return (
    <Animated.View style={[{ overflow: "hidden" }, viewport]}>
      <DisclosureBody expanded={panel === "permission"} onHeight={measurePermissions}>
        {permissions}
      </DisclosureBody>
      <DisclosureBody expanded={panel === "speed"} onHeight={measureSpeed}>
        {speed}
      </DisclosureBody>
    </Animated.View>
  );
}

function DisclosureBody({
  expanded,
  children,
  onHeight,
}: {
  expanded: boolean;
  children: ReactNode;
  onHeight: (height: number) => void;
}) {
  const opacity = useTween(expanded ? 1 : 0, { duration: duration(expanded) });
  const content = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  return (
    <Animated.View
      pointerEvents={expanded ? "auto" : "none"}
      accessibilityElementsHidden={!expanded}
      importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
      // Measure the natural body, independent of the height of the clipping viewport.
      onLayout={({ nativeEvent }) => onHeight(nativeEvent.layout.height)}
      style={[
        {
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          paddingHorizontal: 12,
          paddingVertical: 6,
          zIndex: expanded ? 1 : 0,
        },
        content,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** Native arrow morph: the chevron bends upward as the shaft grows out from its tip. */
export function DisclosureIndicator({ expanded, color }: { expanded: boolean; color: string }) {
  const progress = useTween(expanded ? 1 : 0, { duration: duration(expanded) });

  const head = useAnimatedProps(() => {
    const t = progress.get();
    const ends = 9 + 6 * t;

    return { d: `M6 ${ends} L12 ${15 - 8 * t} L18 ${ends}` };
  });

  const shaft = useAnimatedProps(() => {
    const t = progress.get();
    const tip = 15 - 8 * t;

    return { d: `M12 ${tip} V${tip + 12 * t}`, opacity: t };
  });

  return (
    <Svg
      width={13}
      height={13}
      viewBox={iconStyle.viewBox}
      fill="none"
      stroke={color}
      strokeWidth={iconStyle.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessible={false}
    >
      <AnimatedPath animatedProps={head} />
      <AnimatedPath animatedProps={shaft} />
    </Svg>
  );
}
