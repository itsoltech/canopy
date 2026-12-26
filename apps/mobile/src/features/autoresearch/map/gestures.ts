import {
  GestureStateManager,
  useCompetingGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
  type PanGestureActiveEvent,
} from "react-native-gesture-handler";
import { cancelAnimation, useDerivedValue, useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { constrain, hit, zoom, type Camera, type Layout } from "./layout";

const DRAG = 6;

export function useMapGestures(layout: Layout, camera: SharedValue<Camera>, onSelect: (index: number) => void) {
  const pressed = useSharedValue<number | undefined>(undefined);
  const pinching = useSharedValue(false);
  const start = useSharedValue<{ view: Camera; focal: { x: number; y: number }; scale: number } | null>(null);

  const pinch = usePinchGesture({
    onActivate: () => {
      "worklet";
      cancelAnimation(camera);
      start.set(null);
      pinching.set(true);
    },
    onUpdate: (event) => {
      "worklet";

      // Only updates with both fingers down have a reliable focal point on both platforms.
      if (event.numberOfPointers !== 2) return;
      const focal = { x: event.focalX, y: event.focalY };
      const from = start.get();

      if (!from) start.set({ view: camera.get(), focal, scale: event.scale || 1 });
      else camera.set(zoom(layout, from.view, from.focal, focal, event.scale / from.scale));
    },
    onFinalize: () => {
      "worklet";
      pinching.set(false);
    },
  });

  // Give vertical swipes to the surrounding ScrollView whenever the tree fits vertically.
  const free = useDerivedValue(() => camera.get().scale > layout.fitY);
  const horizontal = useDerivedValue(() => !free.get() && camera.get().scale > layout.fitX);

  const drag = (event: PanGestureActiveEvent) => {
    "worklet";

    if (pinching.get() || event.numberOfPointers !== 1) return;
    const view = camera.get();
    camera.set(constrain(layout, { ...view, x: view.x + event.changeX, y: view.y + event.changeY }));
  };

  const pan = usePanGesture({ enabled: free, minDistance: DRAG, onUpdate: drag });

  const sideways = usePanGesture({
    enabled: horizontal,
    activeOffsetX: [-DRAG, DRAG],
    failOffsetY: [-DRAG, DRAG],
    onUpdate: drag,
  });

  const tap = useTapGesture({
    maxDistance: DRAG,
    onTouchesDown: ({ numberOfTouches, handlerTag }) => {
      "worklet";

      if (numberOfTouches > 1) GestureStateManager.fail(handlerTag);
    },
    onBegin: (event) => {
      "worklet";
      cancelAnimation(camera);
      pressed.set(hit(layout, camera.get(), event));
    },
    onActivate: (event) => {
      "worklet";
      const index = hit(layout, camera.get(), event);

      if (index !== undefined && index === pressed.get()) scheduleOnRN(onSelect, index);
    },
    onFinalize: () => {
      "worklet";
      pressed.set(undefined);
    },
  });

  const gesture = useCompetingGestures(useSimultaneousGestures(pan, sideways, pinch), tap);

  return { gesture, pressed };
}
