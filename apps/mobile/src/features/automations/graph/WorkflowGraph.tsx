import type { FlowGraph } from "@canopy/domain/automations";
import { retain, sameItems } from "@canopy/domain/same-items";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useSharedValue } from "react-native-reanimated";
import { IconButton, raised } from "../../../ui/Button";
import { useColors } from "../../../ui/theme";
import { Connections } from "./Connections";
import { center, fit, stepBox, WIDTH, zoom, type Area, type PreviewPath, type Box } from "./geometry";
import { useGraphGestures } from "./gestures";
import { StepCard } from "./StepCard";

interface Props {
  flow: FlowGraph;
  selected: string;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  path?: PreviewPath;
}

function useViewport(boxes: Box[], area: Area, preview: boolean, selected: string, onMove: Props["onMove"]) {
  const fitted = useMemo(() => fit(boxes, area), [boxes, area]);
  const camera = useSharedValue(fitted);
  const drag = useSharedValue<Box | null>(null);
  const previous = useRef({ boxes, area, preview, selected });
  const dropping = useRef(false);
  const minimum = Math.min(0.25, fitted.scale);

  // Reframe after arranging, adding or deleting steps. Preserve the user's zoom
  // during a drag and while typing in the inspector.
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { boxes, area, preview, selected };

    if (dropping.current) {
      dropping.current = false;
      drag.set(null);

      return;
    }

    if (area !== last.area || preview !== last.preview || boxes !== last.boxes) {
      camera.set(fitted);
      drag.set(null);
    } else if (selected !== last.selected) {
      const box = boxes.find((b) => b.id === selected);

      if (!box) return;
      const view = camera.get();
      const midpoint = center(area);
      const x = view.x + (box.x + WIDTH / 2) * view.scale;
      const y = view.y + (box.y + box.height / 2) * view.scale;

      if (x < 0 || x > area.width || y < 0 || y > midpoint.y * 2)
        camera.set({ ...view, x: view.x + midpoint.x - x, y: view.y + midpoint.y - y });
    }
  }, [boxes, area, camera, drag, fitted, preview, selected]);

  function move(id: string, x: number, y: number) {
    dropping.current = true;
    onMove(id, x, y);
  }

  function adjust(factor: number) {
    const midpoint = center(area);
    camera.set(zoom(camera.get(), midpoint, midpoint, factor, minimum));
  }

  return { camera, drag, minimum, move, adjust, reset: () => camera.set(fitted) };
}

function sameBox(a: Box, b: Box) {
  return a.id === b.id && a.x === b.x && a.y === b.y && a.height === b.height;
}

export function WorkflowGraph({ flow, selected, onSelect, onMove, path }: Props) {
  const c = useColors();
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [retainLayout] = useState(() => retain<Box[]>((a, b) => sameItems(a, b, sameBox)));
  const boxes = useMemo(() => retainLayout(flow.nodes.map(stepBox)), [flow.nodes, retainLayout]);
  const preview = path !== undefined;
  const { camera, drag, minimum, move, adjust, reset } = useViewport(boxes, area, preview, selected, onMove);
  const gesture = useGraphGestures(boxes, camera, minimum, drag, preview, onSelect, move);

  return (
    <GestureHandlerRootView style={[layout.graph, { backgroundColor: c.overlay }]}>
      <GestureDetector gesture={gesture}>
        <View
          style={StyleSheet.absoluteFill}
          onLayout={({ nativeEvent }) => {
            const { width, height } = nativeEvent.layout;
            setArea((old) => (old.width === width && old.height === height ? old : { width, height }));
          }}
        >
          <Connections boxes={boxes} links={flow.links} path={path} camera={camera} drag={drag} />
          {flow.nodes.map(({ id, step }, index) => (
            <StepCard
              key={id}
              box={boxes[index]}
              step={step}
              selected={selected === id}
              active={path?.some((step) => step.id === id)}
              camera={camera}
              drag={drag}
              onSelect={onSelect}
            />
          ))}
        </View>
      </GestureDetector>
      <View style={[layout.controls, raised(c), { backgroundColor: c.surface }]}>
        <IconButton label="Zoom out" icon="minus" onPress={() => adjust(1 / 1.4)} />
        <IconButton label="Zoom in" icon="plus" onPress={() => adjust(1.4)} />
        <IconButton label="Fit to view" icon="arrows-pointing-out" onPress={reset} />
      </View>
    </GestureHandlerRootView>
  );
}

const layout = StyleSheet.create({
  graph: { flex: 1, overflow: "hidden", direction: "ltr" },
  controls: { position: "absolute", bottom: 8, left: 8, flexDirection: "row", borderRadius: 10 },
});
