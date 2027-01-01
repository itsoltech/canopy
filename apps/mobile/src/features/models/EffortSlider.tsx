import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { motion, useTween } from "../../ui/motion";
import { font, styles, useColors } from "../../ui/theme";
import { effortLabel } from "./catalog";

const rail = 28;
const thumb = 24;
const inset = rail / 2;

interface EffortSliderProps {
  compact?: boolean;
  steps: string[];
  value: string;
  onSelect: (effort: string) => void;
}

/** Pointer movement previews the nearest stop; only release or an accessibility action commits it. */
export function EffortSlider({ steps, value, onSelect, compact }: EffortSliderProps) {
  const c = useColors();
  const [preview, onPreview] = useState<string>();
  const [width, setWidth] = useState(0);
  const lastPreview = useRef<string | undefined>(undefined);
  const index = steps.indexOf(preview ?? value);
  const last = Math.max(1, steps.length - 1);
  const span = Math.max(0, width - rail);
  const fraction = useTween(Math.max(0, index) / last, { duration: motion.quick, instant: preview !== undefined });
  const fill = useAnimatedStyle(() => ({ width: rail + span * fraction.get() }));
  const position = useAnimatedStyle(() => ({ transform: [{ translateX: span * fraction.get() }] }));

  function stepAt(x: number) {
    return steps[Math.max(0, Math.min(steps.length - 1, Math.round(((x - inset) / Math.max(span, 1)) * last)))];
  }

  function updatePreview(next: string | undefined) {
    if (next === lastPreview.current) return;
    lastPreview.current = next;
    onPreview(next);
  }

  function commit(step: string | undefined) {
    lastPreview.current = undefined;
    onPreview(undefined);

    if (step !== undefined) onSelect(step);
  }

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Reasoning effort"
      accessibilityValue={{
        min: 0,
        max: Math.max(0, steps.length - 1),
        now: Math.max(0, index),
        text: effortLabel(preview ?? value),
      }}
      accessibilityActions={[
        { name: "increment" },
        { name: "decrement" },
        { name: "activate", label: "Select effort" },
      ]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (actionName === "activate") commit(steps[Math.max(index, 0)]);

        if (actionName === "increment") commit(steps[Math.min(index + 1, steps.length - 1)]);

        if (actionName === "decrement") commit(steps[Math.max(index - 1, 0)]);
      }}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      onStartShouldSetResponder={() => width > rail}
      onResponderGrant={({ nativeEvent }) => updatePreview(stepAt(nativeEvent.locationX))}
      onResponderMove={({ nativeEvent }) => updatePreview(stepAt(nativeEvent.locationX))}
      onResponderRelease={({ nativeEvent }) => commit(stepAt(nativeEvent.locationX))}
      onResponderTerminate={() => updatePreview(undefined)}
      onResponderTerminationRequest={() => false}
      style={{ paddingVertical: compact ? 2 : 8, gap: compact ? 2 : 8 }}
    >
      <View pointerEvents="none" style={[s.rail, { backgroundColor: c.rule }]}>
        {index >= 0 && (
          <Animated.View style={[s.rail, { position: "absolute" }, fill]}>
            <View
              style={{ width, height: rail, backgroundImage: `linear-gradient(to right, ${c.brand}b3, ${c.brand})` }}
            />
          </Animated.View>
        )}
        {steps.map((step, i) => (
          <View
            key={step}
            style={[s.dot, { left: inset - 2 + (span * i) / last, backgroundColor: i < index ? c.onAccent : c.faint }]}
          />
        ))}
        <Animated.View
          style={[
            s.thumb,
            { backgroundColor: index < 0 ? c.overlay : "#ffffff", borderColor: index < 0 ? c.faint : c.ring },
            position,
          ]}
        />
      </View>
      {compact ? (
        <Text
          pointerEvents="none"
          style={[styles.overlayMeta, { color: c.text, textAlign: "center", fontFamily: font.medium }]}
        >
          {effortLabel(preview ?? value)}
        </Text>
      ) : (
        <View pointerEvents="none" style={{ flexDirection: "row" }} importantForAccessibility="no-hide-descendants">
          {steps.map((step, i) => {
            const end = i === 0 || i === last;

            return (
              <Text
                key={step}
                style={[
                  styles.overlayMeta,
                  {
                    flex: end ? 1.4 : 2,
                    color: i === index ? c.text : c.muted,
                    fontFamily: i === index ? font.semibold : font.regular,
                    textAlign: i === 0 ? "left" : i === last ? "right" : "center",
                  },
                ]}
              >
                {effortLabel(step)}
              </Text>
            );
          })}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  rail: { height: rail, borderRadius: inset, overflow: "hidden" },
  dot: { position: "absolute", top: inset - 2, width: 4, height: 4, borderRadius: 2 },
  thumb: {
    position: "absolute",
    top: (rail - thumb) / 2,
    left: (rail - thumb) / 2,
    width: thumb,
    height: thumb,
    borderRadius: thumb / 2,
    borderWidth: 1,
    boxShadow: "0px 1px 2px #00000022",
  },
});
