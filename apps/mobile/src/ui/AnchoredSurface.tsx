import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, BackHandler, Keyboard, Pressable, Text, View, useWindowDimensions } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, {
  measure,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import type { EdgeInsets } from "react-native-safe-area-context";
import type { AnchoredContent } from "./AnchoredOverlay";
import { useKeyboardFrame } from "./KeyboardWindow";
import { useMotion } from "./motion";
import { useDisclosureMotion } from "./disclosure-motion";
import { useOverlaySwipe } from "./useOverlaySwipe";
import { IconButton } from "./Button";
import { styles, useColors } from "./theme";
import { useAppActive } from "./active";

/** Measure on the UI thread when layout, keyboard or window dimensions change instead of polling every vsync. */
function useAnchorBounds(
  content: AnchoredContent,
  host: AnimatedRef<ComponentRef<typeof View>>,
  insets: EdgeInsets,
  hostLayout?: SharedValue<number>,
) {
  const keyboard = useKeyboardFrame();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { anchor: anchorRef, anchorLayout, anchorMotion, maxHeight, attached } = content;
  const bounds = useSharedValue({ left: 0, bottom: 0, width: 0, maxHeight: 0 });
  const [positioned, setPositioned] = useState(false);
  const active = useAppActive();

  const measureOnce = useCallback(() => {
    "worklet";
    const frame = measure(host);
    const anchor = measure(anchorRef);

    if (!frame || !anchor) return false;

    const edge = Math.min(
      anchor.pageY + (attached ? anchor.height : 0) - frame.pageY,
      frame.height + keyboard.height.get() - insets.bottom,
    );

    const left = Math.max(insets.left + 8, anchor.pageX - frame.pageX);

    const next = {
      left,
      bottom: frame.height - edge + (attached ? -1 : 4),
      width: Math.max(0, Math.min(anchor.width, frame.width - insets.right - 8 - left)),
      maxHeight: Math.max(0, Math.min(maxHeight, (frame.height + keyboard.height.get()) * 0.4, edge - insets.top - 8)),
    };

    const previous = bounds.get();

    if ((!previous.width || !previous.maxHeight) && next.width && next.maxHeight) scheduleOnRN(setPositioned, true);

    if (
      next.left !== previous.left ||
      next.bottom !== previous.bottom ||
      next.width !== previous.width ||
      next.maxHeight !== previous.maxHeight
    )
      bounds.set(next);

    return next.width > 0 && next.maxHeight > 0;
  }, [
    host,
    anchorRef,
    attached,
    keyboard.height,
    insets.bottom,
    insets.left,
    insets.right,
    insets.top,
    maxHeight,
    bounds,
  ]);

  const syncWithRetry = useCallback(
    (retries: number) => {
      "worklet";

      if (measureOnce() || retries <= 0) return;
      requestAnimationFrame(() => syncWithRetry(retries - 1));
    },
    [measureOnce],
  );

  useAnimatedReaction(
    () =>
      active ? [keyboard.height.get(), anchorLayout.get(), hostLayout?.get() ?? 0, anchorMotion?.get() ?? 0] : null,
    (inputs) => {
      if (!inputs) return;

      if (anchorMotion) requestAnimationFrame(measureOnce);
      else measureOnce();
    },
  );

  useEffect(() => {
    if (!active) return;
    scheduleOnUI(syncWithRetry, 8);
  }, [active, syncWithRetry, windowWidth, windowHeight, content]);

  return { style: useAnimatedStyle(() => bounds.get()), positioned };
}

/** Elevated, opaque, content-sized list. Its backdrop consumes outside taps without forwarding them to the feed. */
export function AnchoredSurface({
  content,
  host,
  hostLayout,
  insets,
}: {
  content: AnchoredContent;
  host: AnimatedRef<ComponentRef<typeof View>>;
  hostLayout?: SharedValue<number>;
  insets: EdgeInsets;
}) {
  const c = useColors();
  const { dropdown } = useMotion();
  const disclosure = useDisclosureMotion();
  const bounds = useAnchorBounds(content, host, insets, hostLayout);
  const swipe = useOverlaySwipe(content.onClose);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const focused = useRef(false);

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      content.onClose();

      return true;
    });

    // Android can consume Back in the IME before BackHandler sees it.
    const hidden = Keyboard.addListener("keyboardDidHide", content.onClose);

    return () => {
      back.remove();
      hidden.remove();
    };
  }, [content.onClose]);

  // The first UI-thread measurement supplies the width and height limit before a height entrance starts.
  if (content.disclosure && !bounds.positioned) return null;

  return (
    <View collapsable={false} pointerEvents="box-none" style={{ position: "absolute", inset: 0 }}>
      <GestureDetector gesture={swipe.backdropGesture}>
        <Pressable accessible={false} onPress={content.onClose} style={{ position: "absolute", inset: 0 }} />
      </GestureDetector>
      <Animated.View
        entering={content.disclosure ? disclosure.entering : dropdown.entering}
        exiting={content.disclosure ? disclosure.exiting : dropdown.exiting}
        layout={content.disclosure ? disclosure.layout : undefined}
        accessibilityViewIsModal={content.modal}
        accessibilityLabel={content.label}
        onAccessibilityEscape={content.onClose}
        onLayout={(event) => {
          swipe.measure(event);

          if (!content.modal || focused.current || !event.nativeEvent.layout.width) return;
          focused.current = true;

          if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
        }}
        style={[
          {
            position: "absolute",
            transformOrigin: "bottom center",
            borderRadius: 16,
            borderWidth: 1,
            borderColor: c.line,
            backgroundColor: c.overlay,
            boxShadow: "0px 4px 16px #00000026",
            overflow: "hidden",
          },
          content.attached && {
            borderBottomWidth: 0,
            borderBottomLeftRadius: 0,
            borderBottomRightRadius: 0,
            backgroundColor: c.surface,
            boxShadow: undefined,
          },
          bounds.style,
        ]}
      >
        {!content.attached && (
          <GestureDetector gesture={swipe.headerGesture}>
            <View style={[styles.row, { paddingLeft: 12, paddingRight: 4, minHeight: 40 }]}>
              <Text
                ref={heading}
                accessibilityRole="header"
                numberOfLines={1}
                style={[styles.overlayHeading, { color: c.muted, flex: 1 }]}
              >
                {content.label}
              </Text>
              <IconButton
                icon="x-mark"
                label={`Close ${content.label.toLowerCase()}`}
                size="sm"
                onPress={content.onClose}
              />
            </View>
          </GestureDetector>
        )}
        <GestureDetector gesture={swipe.scrollGesture}>
          <Animated.ScrollView
            bounces={false}
            nestedScrollEnabled
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="none"
            showsVerticalScrollIndicator
            onScroll={swipe.onScroll}
            scrollEventThrottle={16}
            style={{ flexGrow: 0, flexShrink: 1, minHeight: 0 }}
            contentContainerStyle={content.attached ? { padding: 4 } : { padding: 4, paddingRight: 12 }}
          >
            {content.children}
          </Animated.ScrollView>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}
