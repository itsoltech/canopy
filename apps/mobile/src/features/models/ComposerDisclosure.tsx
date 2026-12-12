import Animated, { useAnimatedProps } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { iconStyle } from "@canopy/ui/icons";
import { motion, useTween } from "../../ui/motion";

const duration = (expanded: boolean) => (expanded ? motion.fast : motion.quick);
const AnimatedPath = Animated.createAnimatedComponent(Path);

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
