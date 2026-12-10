import { pointsOnPath, type Point } from "points-on-path";
import { mascotShapes } from "./mascot.ts";

// All mascot bodies are single closed paths in the same 40 × 40 viewBox.
const samples = 128;
const centerX = 20;
const contours = new Map<string, number[]>();

const anchoredPaths = new Set<string>(
  mascotShapes.filter((s) => "morphFromStart" in s && s.morphFromStart).map((s) => s.body),
);

function clockwiseFromTop(points: Point[], fromStart: boolean): Point[] {
  let area = 0;

  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i]!;
    const [nextX, nextY] = points[(i + 1) % points.length]!;
    area += x * nextY - y * nextX;
  }

  if (area < 0) points.reverse();

  if (fromStart) return points;

  // Match the top centre of each silhouette, independent of where its SVG starts drawing.
  let top = Infinity;
  let next = 0;

  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i]!;
    const j = (i + 1) % points.length;
    const [nextX, nextY] = points[j]!;

    if (centerX < Math.min(x, nextX) || centerX >= Math.max(x, nextX)) continue;
    const crossing = y + ((centerX - x) / (nextX - x)) * (nextY - y);

    if (crossing < top) {
      top = crossing;
      next = j;
    }
  }

  if (!Number.isFinite(top)) throw new Error("Mascot outline must cross the centre of its viewBox");
  const start: Point = [centerX, top];

  return [start, ...points.slice(next), ...points.slice(0, next), start];
}

// Keep sharp tips and notches in the nearest sample slot so settling on the exact SVG is seamless.
function preserveCorners(points: Point[], distances: number[], perimeter: number, coords: number[]) {
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i]!;
    const [prevX, prevY] = points[i - 1]!;
    const [nextX, nextY] = points[i + 1]!;
    const dx = x - prevX;
    const dy = y - prevY;
    const ex = nextX - x;
    const ey = nextY - y;
    const turn = Math.atan2(dx * ey - dy * ex, dx * ex + dy * ey);
    const slot = Math.round((distances[i]! / perimeter) * samples);

    if (Math.abs(turn) > 0.3 && slot > 0 && slot < samples) {
      coords[2 * slot] = x;
      coords[2 * slot + 1] = y;
    }
  }
}

/** Match vertices by distance around the perimeter, keeping a bounded cache of recent shapes. */
export function mascotContour(body: string): number[] {
  const cached = contours.get(body);

  if (cached) return cached;
  const [outline] = pointsOnPath(body, 0.01);

  if (!outline?.length) throw new Error("Mascot outline must contain a closed path");

  const points = clockwiseFromTop(outline, anchoredPaths.has(body)).filter(
    ([x, y], i, all) => i === 0 || x !== all[i - 1]![0] || y !== all[i - 1]![1],
  );

  const distances = [0];
  let perimeter = 0;

  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    const [prevX, prevY] = points[i - 1]!;
    perimeter += Math.hypot(x - prevX, y - prevY);
    distances.push(perimeter);
  }

  const coords: number[] = [];
  let edge = 0;

  for (let i = 0; i < samples; i++) {
    const distance = (perimeter * i) / samples;

    while (distances[edge + 1]! <= distance) edge++;
    const t = (distance - distances[edge]!) / (distances[edge + 1]! - distances[edge]!);
    const [x, y] = points[edge]!;
    const [nextX, nextY] = points[edge + 1]!;
    coords.push(x + (nextX - x) * t, y + (nextY - y) * t);
  }

  preserveCorners(points, distances, perimeter, coords);

  if (contours.size >= 128) {
    const oldest = contours.keys().next();

    if (!oldest.done) contours.delete(oldest.value);
  }

  contours.set(body, coords);

  return coords;
}

/** An interrupted transition can use its displayed coordinates as the next starting contour. */
export function mixMascotContours(from: readonly number[], to: readonly number[], progress: number): number[] {
  "worklet";

  return from.map((value, i) => value + (to[i]! - value) * progress);
}

export function mascotContourPath(points: readonly number[]): string {
  "worklet";
  let path = "";

  for (let i = 0; i < points.length; i += 2) {
    const x = Math.round(points[i]! * 100) / 100;
    const y = Math.round(points[i + 1]! * 100) / 100;
    path += `${i === 0 ? "M" : "L"}${x} ${y}`;
  }

  return path + "Z";
}
