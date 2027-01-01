import {
  useCompetingGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import { useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { hit, zoom, type Box, type Camera, type Drag, type Point } from "./geometry";

const THRESHOLD = 6;

function coordinate(value: number) {
  "worklet";

  return Math.round(Math.max(-100000, Math.min(100000, value)));
}

function usePinch(
  camera: SharedValue<Camera>,
  minimum: number,
  drag: Drag,
  pickup: Drag,
  pinching: SharedValue<boolean>,
) {
  const start = useSharedValue<{ camera: Camera; focal: Point; base: number } | null>(null);

  return usePinchGesture({
    onActivate: () => {
      "worklet";
      start.set(null);
      pinching.set(true);
      pickup.set(null);
      drag.set(null);
    },
    onUpdate: (event) => {
      "worklet";

      if (event.numberOfPointers < 2) return;

      // The first update has a reliable focal point on both platforms.
      const focal = { x: event.focalX, y: event.focalY };
      const initial = start.get();

      if (!initial) start.set({ camera: camera.get(), focal, base: event.scale || 1 });
      else camera.set(zoom(initial.camera, initial.focal, focal, event.scale / initial.base, minimum));
    },
    onFinalize: () => {
      "worklet";
      pinching.set(false);
    },
  });
}

export function useGraphGestures(
  boxes: Box[],
  camera: SharedValue<Camera>,
  minimum: number,
  drag: Drag,
  readOnly: boolean,
  onSelect: (id: string) => void,
  onMove: (id: string, x: number, y: number) => void,
) {
  const pinching = useSharedValue(false);
  const pickup = useSharedValue<Box | null>(null);
  const pinch = usePinch(camera, minimum, drag, pickup, pinching);

  const pan = usePanGesture({
    minDistance: THRESHOLD,
    onBegin: (event) => {
      "worklet";
      pickup.set(readOnly || event.numberOfPointers > 1 ? null : hit(boxes, camera.get(), event));
    },
    onUpdate: (event) => {
      "worklet";

      if (pinching.get() || event.numberOfPointers > 1) {
        pickup.set(null);
        drag.set(null);

        return;
      }

      const view = camera.get();
      const box = pickup.get();

      if (box && !readOnly) {
        drag.set({
          ...box,
          x: coordinate(box.x + event.translationX / view.scale),
          y: coordinate(box.y + event.translationY / view.scale),
        });
      } else {
        camera.set({ ...view, x: view.x + event.changeX, y: view.y + event.changeY });
      }
    },
    onDeactivate: ({ canceled }) => {
      "worklet";
      const from = pickup.get();
      const to = drag.get();

      if (!readOnly && !canceled && from && to && (to.x !== from.x || to.y !== from.y)) {
        scheduleOnRN(onMove, to.id, to.x, to.y);
      } else drag.set(null);
    },
  });

  const tap = useTapGesture({
    maxDistance: THRESHOLD,
    onActivate: (event) => {
      "worklet";
      const box = hit(boxes, camera.get(), event);

      if (box) scheduleOnRN(onSelect, box.id);
    },
  });

  return useCompetingGestures(useSimultaneousGestures(pan, pinch), tap);
}
