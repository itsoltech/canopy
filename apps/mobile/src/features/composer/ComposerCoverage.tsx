import { useCallback, useRef, type ReactNode } from "react";
import { useFocusEffect } from "expo-router";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";
import Animated, {
  measure,
  useAnimatedRef,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useContentInsets } from "../../ui/ScreenFrame";
import { useKeyboardFrame } from "../../ui/KeyboardWindow";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { useComposerMotion } from "./ComposerFold";
import { useAppActive } from "../../ui/active";

/** Measure the entire visible stack, including trays and the footer, on the UI thread.
 * Native insets extend the scroll range without relaying animation frames through React or laying out rows.
 * Keyboard scroll views already own the safe area, so subtract it here rather than reserving it twice. */
export function ComposerCoverage({
  children,
  value,
  resizeInset,
  fade,
  latest,
}: {
  children: ReactNode;
  value?: SharedValue<number>;
  /** A composer that expands for editing also gives its space back when the draft is empty. */
  resizeInset?: boolean;
  fade?: ReactNode;
  /** Floats above the visible stack, outside its clipping and measurement. */
  latest?: ReactNode;
}) {
  const stack = useAnimatedRef<Animated.View>();
  const insets = useContentInsets();
  const safe = insets.bottom;
  const viewport = useWindowDimensions().height;
  const keyboard = useKeyboardFrame();
  const reduced = useReducedMotion();
  const active = useAppActive();
  const { progress, writing } = useComposerMotion();
  const enabled = useSharedValue(false);
  const pending = useSharedValue(false);
  const lastLayoutHeight = useRef(0);
  const layoutHeight = useSharedValue(0);
  const previousFold = useSharedValue(0);
  const previousWriting = useSharedValue(0);
  const natural = useSharedValue(0);
  const height = useSharedValue(safe);

  const size = useAnimatedStyle(() => {
    if (!value) return {};

    return { height: natural.get() > 0 ? height.get() : value.get() + safe };
  });

  const maxHeight = useDerivedValue(() => Math.max(80, viewport + keyboard.height.get() - insets.top - 96));
  const bounds = useAnimatedStyle(() => (value ? { maxHeight: maxHeight.get() } : {}));

  useAnimatedReaction(
    () => (natural.get() > 0 ? height.get() - safe : null),
    (next) => {
      if (!value || next === null) return;
      // Scroll-driven folding retains its reserve so synthetic scroll events cannot reopen the composer.
      value.set(Math.max(resizeInset ? 0 : value.get(), next));
    },
  );

  const measureStack = useCallback(() => {
    "worklet";

    pending.set(false);

    if (!enabled.get()) return;
    const box = measure(stack);
    const folding = previousFold.get() !== progress.get() || previousWriting.get() !== writing.get();
    previousFold.set(progress.get());
    previousWriting.set(writing.get());

    if (!box || Math.abs(box.height - natural.get()) < 0.25) return;
    const first = natural.get() === 0;
    natural.set(box.height);
    height.set(
      first || folding || reduced ? box.height : withTiming(box.height, { duration: motion.fast, easing: smoothOut }),
    );
  }, [enabled, height, natural, pending, previousFold, previousWriting, progress, reduced, stack, writing]);

  // Follow animated constraints on the UI thread, and wake for content changes via onLayout.
  // Each invalidation requests at most one measurement after the layout has had a frame to update.
  useAnimatedReaction(
    () => (enabled.get() ? [layoutHeight.get(), progress.get(), writing.get(), maxHeight.get()] : null),
    (inputs) => {
      if (!inputs || pending.get()) return;
      pending.set(true);
      requestAnimationFrame(measureStack);
    },
  );

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = event.nativeEvent.layout.height;

      if (next === lastLayoutHeight.current) return;
      lastLayoutHeight.current = next;
      layoutHeight.set(next);
    },
    [layoutHeight],
  );

  useFocusEffect(
    useCallback(() => {
      enabled.set(Boolean(value) && active);

      return () => enabled.set(false);
    }, [enabled, value, active]),
  );

  return (
    <Animated.View collapsable={false} pointerEvents="box-none" style={[{ flexShrink: 1, minHeight: 0 }, size]}>
      {value && fade}
      {latest}
      <Animated.View style={value ? { flex: 1, overflow: "hidden" } : undefined}>
        <Animated.View
          ref={stack}
          collapsable={false}
          pointerEvents="box-none"
          onLayout={value ? onLayout : undefined}
          style={[value ? { position: "absolute", bottom: 0, left: 0, right: 0 } : undefined, bounds]}
        >
          {children}
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}
