import type { FlowGraph } from "@canopy/domain/automations";
import type { SharedValue } from "react-native-reanimated";

export const WIDTH = 240;
const HEIGHT = 72;
export const BRANCH_HEIGHT = 28;
const CONTROLS = 52;

export type PreviewPath = readonly { id: string; port: string }[];

export type Point = { x: number; y: number };

export type Box = Point & { id: string; height: number };

export type Camera = Point & { scale: number };

export type Area = { width: number; height: number };

export type Drag = SharedValue<Box | null>;

// Keep prompts and other form data out of the gesture worklets.
export function stepBox({ id, x, y, step }: FlowGraph["nodes"][number]): Box {
  return { id, x, y, height: HEIGHT + (step.kind === "condition" ? BRANCH_HEIGHT : 0) };
}

export function fit(boxes: Box[], area: Area): Camera {
  if (!boxes.length) return { x: 0, y: 0, scale: 1 };

  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x)) + WIDTH;
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  const height = Math.max(1, area.height - CONTROLS);
  const scale = Math.min(1.1, Math.max(1, area.width - 24) / (right - left), Math.max(1, height - 24) / (bottom - top));

  return { x: (area.width - (left + right) * scale) / 2, y: (height - (top + bottom) * scale) / 2, scale };
}

export function hit(boxes: Box[], camera: Camera, point: Point) {
  "worklet";
  const x = (point.x - camera.x) / camera.scale;
  const y = (point.y - camera.y) / camera.scale;

  // Later steps paint over earlier ones.
  for (let i = boxes.length - 1; i >= 0; i--) {
    const box = boxes[i];

    if (x >= box.x && x <= box.x + WIDTH && y >= box.y && y <= box.y + box.height) return box;
  }

  return null;
}

export function zoom(camera: Camera, from: Point, to: Point, factor: number, minimum: number): Camera {
  "worklet";
  const scale = Math.min(2.5, Math.max(minimum, camera.scale * factor));
  const ratio = scale / camera.scale;

  return { scale, x: to.x - (from.x - camera.x) * ratio, y: to.y - (from.y - camera.y) * ratio };
}

export function center(area: Area) {
  return { x: area.width / 2, y: (area.height - CONTROLS) / 2 };
}
