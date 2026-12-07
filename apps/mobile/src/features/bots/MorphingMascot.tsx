import { useId, useMemo } from "react";
import { Path } from "react-native-svg";
import Animated, {
  useAnimatedProps,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { mascotContour, mascotContourPath, mixMascotContours } from "@canopy/ui/mascot-contour";
import { inOut, motion } from "../../ui/motion";
import type { MascotCues, MascotDrawing } from "./BotAvatar";
import { AnimatedMascot } from "./AnimatedMascot";
import { mascotGlassIds } from "./MascotGlass";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const faceOriginY = 20;

interface Geometry {
  d: string;
  points: number[];
  eyeY: number;
}

function interpolate(from: Geometry, to: Geometry, progress: number): Geometry {
  "worklet";

  if (progress <= 0) return from;

  if (progress >= 1) return to;

  const points = mixMascotContours(from.points, to.points, progress);

  return { d: mascotContourPath(points), points, eyeY: from.eyeY + (to.eyeY - from.eyeY) * progress };
}

/** The preview owns one animated outline. Its expressions and eye motion continue while its shape changes. */
export function MorphingMascot({ body, ...props }: MascotCues & MascotDrawing) {
  const ids = mascotGlassIds(useId());
  const target = useMemo(() => ({ d: body.body, points: mascotContour(body.body), eyeY: body.eyeY }), [body]);
  const segment = useSharedValue({ from: target, to: target });
  const progress = useSharedValue(1);

  const displayed = useDerivedValue(() => {
    const { from, to } = segment.get();

    return interpolate(from, to, progress.get());
  });

  useAnimatedReaction(
    () => target,
    (next) => {
      if (next.d === segment.get().to.d) return;
      segment.set({ from: displayed.get(), to: next });
      progress.set(0);
      progress.set(withTiming(1, { duration: motion.slow, easing: inOut }));
    },
  );

  const pathProps = useAnimatedProps(() => ({ d: displayed.get().d }));
  const faceOffset = useDerivedValue(() => displayed.get().eyeY - faceOriginY);
  const centeredFace = useMemo(() => ({ ...body, eyeY: faceOriginY }), [body]);

  return (
    <AnimatedMascot
      {...props}
      body={centeredFace}
      faceOffset={faceOffset}
      glassIds={ids}
      bodyPath={
        <>
          <AnimatedPath
            fill={`url(#${ids.base})`}
            fillOpacity={0.93}
            stroke={props.glass.shadow}
            strokeOpacity={0.2}
            strokeWidth={0.9}
            strokeLinejoin="round"
            animatedProps={pathProps}
          />
          <AnimatedPath fill={`url(#${ids.core})`} animatedProps={pathProps} />
          <AnimatedPath
            fill={`url(#${ids.glaze})`}
            stroke={`url(#${ids.rim})`}
            strokeWidth={0.9}
            strokeLinejoin="round"
            animatedProps={pathProps}
          />
        </>
      }
    />
  );
}
