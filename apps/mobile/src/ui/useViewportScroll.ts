import { useEffect, useState } from "react";
import {
  useAnimatedScrollHandler,
  useComposedEventHandler,
  useSharedValue,
  type ScrollHandlerProcessed,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Viewport } from "./viewport";

/** Refresh visible decorations while the list scrolls and when a drag or fling ends. */
export function useViewportScroll(onScroll?: ScrollHandlerProcessed, paused = false) {
  const [viewport] = useState(() => new Viewport());
  const lastCheck = useSharedValue(0);
  const refresh = viewport.refresh;

  useEffect(() => {
    if (!paused) refresh();
  }, [paused, refresh]);

  const viewportScroll = useAnimatedScrollHandler({
    onScroll() {
      if (paused) return;
      const now = Date.now();

      if (now - lastCheck.get() < 100) return;
      lastCheck.set(now);
      scheduleOnRN(refresh);
    },
    onMomentumEnd() {
      scheduleOnRN(refresh);
    },
    onEndDrag() {
      scheduleOnRN(refresh);
    },
  });

  const scroll = useComposedEventHandler([onScroll ?? null, viewportScroll]);

  return { viewport, scroll };
}
