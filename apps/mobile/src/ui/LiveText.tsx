import { useEffect, useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { motion, useReducedMotion } from "./motion";
import { useColors } from "./theme";
import { useAppActive } from "./active";
import { useViewportVisibility } from "./viewport";

const shimmer = motion.shimmer;

// Three concentric clipped highlight bands feather the sweep edge with 6 animated nodes instead of 48.
const bands = [
  { widthFraction: 1, opacity: 0.25 },
  { widthFraction: 0.64, opacity: 0.35 },
  { widthFraction: 0.32, opacity: 0.5 },
] as const;

interface LiveTextProps {
  children: string;
  style?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  /** Pass when a parent already tracks viewport visibility to avoid registering a second reader. */
  visible?: boolean;
}

/** Muted live text with the web's left-to-right sweep. Only the base text participates in layout or accessibility. */
export function LiveText({ children, style, containerStyle, visible }: LiveTextProps) {
  const c = useColors();
  const reduced = useReducedMotion();
  const trackOwn = visible === undefined;
  const viewport = useViewportVisibility(trackOwn);
  const shown = visible ?? viewport.visible;
  const active = useAppActive() && shown;
  const progress = useSharedValue(0);
  const [width, setWidth] = useState(0);
  const [inkWidth, setInkWidth] = useState(0);
  const textStyle = [style, { color: c.muted }];

  useEffect(() => {
    cancelAnimation(progress);
    progress.set(0);

    if (active && !reduced) {
      // The live system subscription above owns this guard; Reanimated's default remembers startup only.
      progress.set(
        withRepeat(
          withTiming(1, { duration: shimmer.duration, easing: Easing.linear, reduceMotion: ReduceMotion.Never }),
          -1,
          false,
          undefined,
          ReduceMotion.Never,
        ),
      );
    }

    return () => cancelAnimation(progress);
  }, [progress, reduced, active]);

  const highlightWidth = Math.min(width, inkWidth);

  return (
    <View
      ref={trackOwn ? viewport.ref : undefined}
      onLayout={trackOwn ? viewport.onLayout : undefined}
      collapsable={false}
      style={[{ minWidth: 0, flexShrink: 1, overflow: "hidden" }, containerStyle]}
    >
      <Text
        numberOfLines={1}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        onTextLayout={({ nativeEvent }) => setInkWidth(nativeEvent.lines[0]?.width ?? 0)}
        style={textStyle}
      >
        {children}
      </Text>
      {!reduced && active && highlightWidth > 0 && (
        <View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={StyleSheet.absoluteFill}
        >
          {bands.map((band) => (
            <HighlightBand
              key={band.widthFraction}
              widthFraction={band.widthFraction}
              opacity={band.opacity}
              progress={progress}
              width={width}
              inkWidth={highlightWidth}
              style={[style, { color: c.shimmerHighlight }]}
            >
              {children}
            </HighlightBand>
          ))}
        </View>
      )}
    </View>
  );
}

function HighlightBand({
  widthFraction,
  opacity,
  progress,
  width,
  inkWidth,
  children,
  style,
}: {
  widthFraction: number;
  opacity: number;
  progress: SharedValue<number>;
  width: number;
  inkWidth: number;
  children: string;
  style?: StyleProp<TextStyle>;
}) {
  const backgroundWidth = inkWidth * shimmer.backgroundSize;
  const fullBand = backgroundWidth * (shimmer.end - shimmer.start);
  const bandWidth = fullBand * widthFraction;
  const offset = backgroundWidth * (shimmer.start - shimmer.peak) + (fullBand - bandWidth) * 0.5;
  const travel = inkWidth * shimmer.travel;

  const windowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.get() * travel + offset }],
  }));

  const textStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -(progress.get() * travel + offset) }],
  }));

  return (
    <Animated.View
      style={[
        { position: "absolute", top: 0, bottom: 0, left: 0, width: bandWidth, overflow: "hidden", opacity },
        windowStyle,
      ]}
    >
      <Animated.Text numberOfLines={1} style={[style, { width }, textStyle]}>
        {children}
      </Animated.Text>
    </Animated.View>
  );
}
