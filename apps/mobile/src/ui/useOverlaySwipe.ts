import { useCallback } from "react";
import type { LayoutChangeEvent } from "react-native";
import {
  GestureStateManager,
  useNativeGesture,
  usePanGesture,
  useSimultaneousGestures,
} from "react-native-gesture-handler";
import { useAnimatedScrollHandler, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { shouldDismissSheet } from "./sheet-gesture";

const DOWNWARD_ACTIVATION = 8;

/** A downward swipe closes the overlay on the UI thread; a scrolled list first returns to its top. */
export function useOverlaySwipe(onClose: () => void) {
  const scrollY = useSharedValue(0);
  const height = useSharedValue(0);

  const finish = useCallback(
    (translationY: number, translationX: number, velocityY: number, canceled: boolean) => {
      "worklet";

      if (
        !canceled &&
        translationY > DOWNWARD_ACTIVATION &&
        translationY > Math.abs(translationX) * 1.5 &&
        shouldDismissSheet(translationY, height.get(), velocityY)
      ) {
        scheduleOnRN(onClose);
      }
    },
    [height, onClose],
  );

  const backdropGesture = usePanGesture({
    activeOffsetY: DOWNWARD_ACTIVATION,
    failOffsetY: -DOWNWARD_ACTIVATION,
    failOffsetX: [-DOWNWARD_ACTIVATION, DOWNWARD_ACTIVATION],
    maxPointers: 1,
    onDeactivate: ({ translationY, translationX, velocityY, canceled }) => {
      "worklet";
      finish(translationY, translationX, velocityY, canceled);
    },
  });

  const headerGesture = usePanGesture({
    activeOffsetY: DOWNWARD_ACTIVATION,
    failOffsetY: -DOWNWARD_ACTIVATION,
    failOffsetX: [-DOWNWARD_ACTIVATION, DOWNWARD_ACTIVATION],
    maxPointers: 1,
    onDeactivate: ({ translationY, translationX, velocityY, canceled }) => {
      "worklet";
      finish(translationY, translationX, velocityY, canceled);
    },
  });

  const nativeScroll = useNativeGesture();

  const scrollPan = usePanGesture({
    activeOffsetY: DOWNWARD_ACTIVATION,
    failOffsetY: -DOWNWARD_ACTIVATION,
    failOffsetX: [-DOWNWARD_ACTIVATION, DOWNWARD_ACTIVATION],
    maxPointers: 1,
    onBegin: ({ handlerTag }) => {
      "worklet";

      if (scrollY.get() > 0) GestureStateManager.fail(handlerTag);
    },
    onDeactivate: ({ translationY, translationX, velocityY, canceled }) => {
      "worklet";

      if (scrollY.get() <= 0) finish(translationY, translationX, velocityY, canceled);
    },
  });

  const scrollGesture = useSimultaneousGestures(nativeScroll, scrollPan);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.set(event.contentOffset.y);
    },
  });

  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      height.set(event.nativeEvent.layout.height);
    },
    [height],
  );

  return { backdropGesture, headerGesture, scrollGesture, onScroll, measure };
}
