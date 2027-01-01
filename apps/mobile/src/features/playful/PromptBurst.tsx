import { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  clamp,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Path } from "react-native-svg";
import { palette } from "@canopy/ui";
import { particleDelay, particleInk, particles, promptArt } from "@canopy/ui/prompt-art";
import type { PromptEffect } from "@canopy/client-state/playful";
import { motion } from "../../ui/motion";
import { useColors } from "../../ui/theme";

const travel = motion.slow * 2;
const duration = travel + (particles.length - 1) * motion.stagger;

/** One native clock drives the entire burst. Only its final cleanup crosses back to React. */
export const PromptBurst = memo(function PromptBurst({ kind, onEnd }: { kind: PromptEffect; onEnd: () => void }) {
  const elapsed = useSharedValue(0);

  useEffect(() => {
    elapsed.set(
      withTiming(duration, { duration, easing: Easing.linear }, (finished) => {
        if (finished) scheduleOnRN(onEnd);
      }),
    );

    return () => cancelAnimation(elapsed);
  }, [elapsed, onEnd]);

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={layout.row}>
      {particles.map((index) => (
        <Particle key={index} index={index} elapsed={elapsed} kind={kind} />
      ))}
    </View>
  );
});

function Particle({
  index,
  elapsed,
  kind,
}: {
  index: (typeof particles)[number];
  elapsed: SharedValue<number>;
  kind: PromptEffect;
}) {
  const c = useColors();
  const color = particleInk(kind, index, c.dark);
  const direction = index % 2 ? -1 : 1;
  const delay = particleDelay(kind, index) * motion.stagger;
  const remaining = particles.length - 1 - index;

  const style = useAnimatedStyle(() => {
    const t = clamp((elapsed.get() - delay) / travel, 0, 1);

    if (kind === "idea") return ideaStyle(t, remaining);

    const opacity = interpolate(t, [0, 0.2, 0.7, 1], [0, 1, 1, 0]);

    if (kind === "heat")
      return {
        opacity,
        transform: [
          { translateY: interpolate(t, [0, 0.28, 0.64, 1], [8, 0, 0, -8]) },
          { skewX: `${Math.sin(t * Math.PI * 5) * direction * 9}deg` },
          { scale: interpolate(t, [0, 0.28, 0.46, 0.64, 1], [0.4, 1, 0.82, 1, 0.55]) },
        ],
      };

    if (kind === "zerg")
      return {
        opacity,
        transform: [{ translateX: 132 * t - 22 }, { translateY: Math.sin(t * Math.PI * 6) * direction * 2 }],
      };

    return {
      opacity,
      transform: [
        { translateX: interpolate(t, [0, 0.3, 0.65, 1], [(2 - index) * 22, 0, 22, 66]) },
        { translateY: Math.sin(t * Math.PI * 2) * direction },
        { rotate: `${Math.sin(t * Math.PI * 2) * direction * 18}deg` },
        { scale: interpolate(t, [0, 0.3, 0.65, 1], [0.35, 1, 1, 0.5]) },
      ],
    };
  });

  return (
    <Animated.View style={[kind === "heat" && layout.flame, kind === "idea" && remaining > 0 && layout.dot, style]}>
      <Svg width={22} height={18} fill={color}>
        {kind === "swarm" ? (
          <>
            <Path d={promptArt.glint} />
            <Path d={promptArt.cursor} stroke={c.surface} strokeLinejoin="round" />
          </>
        ) : kind === "heat" ? (
          <>
            <Path
              d={promptArt.steam}
              fill="none"
              stroke={palette.amber[500]}
              strokeWidth={1.25}
              strokeLinecap="round"
            />
            <Path d={promptArt.flame} />
            <Path d={promptArt.ember} fill={palette.amber[200]} />
          </>
        ) : kind === "idea" ? (
          remaining ? (
            <Path d={promptArt.thought} />
          ) : (
            <>
              <Path d={promptArt.bulb} />
              <Path
                d={promptArt.filament}
                fill="none"
                stroke={c.surface}
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Path d={promptArt.rays} fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
            </>
          )
        ) : (
          <>
            <Path d={promptArt.dust} opacity={0.5} />
            <Path d={promptArt.bug} />
            <Path d={promptArt.eye} fill={c.surface} />
          </>
        )}
      </Svg>
      {kind === "zerg" && <Legs elapsed={elapsed} color={color} />}
    </Animated.View>
  );
}

function ideaStyle(t: number, remaining: number) {
  "worklet";

  if (remaining === 0)
    return {
      opacity: interpolate(t, [0.12, 0.34, 0.78, 1], [0, 1, 1, 0], "clamp"),
      transform: [
        { translateY: interpolate(t, [0.78, 1], [0, -4], "clamp") },
        { scale: interpolate(t, [0.12, 0.34, 0.78, 1], [0.25, 1, 1, 0.7], "clamp") },
        { rotate: `${interpolate(t, [0.12, 0.34, 0.5], [-18, 6, 0], "clamp")}deg` },
      ],
    };

  return {
    opacity: interpolate(t, [0, 0.24, 0.48, 0.8], [0, 1, 1, 0], "clamp"),
    transform: [
      { translateX: interpolate(t, [0.48, 0.8], [0, remaining * 13], "clamp") },
      { translateY: interpolate(t, [0, 0.24, 0.48, 0.8], [4, -4, 2, 0], "clamp") },
      { scale: interpolate(t, [0, 0.24, 0.48, 0.8], [0.3, 1.25, 1, 0.25], "clamp") },
    ],
  };
}

function Legs({ elapsed, color }: { elapsed: SharedValue<number>; color: string }) {
  const stride = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.floor(elapsed.get() / motion.micro) % 2 ? 1 : -1 }],
  }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, stride]}>
      <Svg width={22} height={18}>
        <Path d={promptArt.legs} fill={color} />
      </Svg>
    </Animated.View>
  );
}

const layout = StyleSheet.create({
  row: { flexDirection: "row", height: 18 },
  flame: { marginEnd: -3 },
  dot: { marginEnd: -9 },
});
