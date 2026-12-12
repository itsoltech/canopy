import type { Geometry } from "./geometry.ts";

export interface Probe {
  readonly axis: "x" | "y" | "z";
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Span {
  low: number;
  high: number;
}

// Positions are Float32 in the unit sphere. Scale the surface tolerance per axis
// so a very thin part remains measurable along its short dimension.
const EPSILON = 2 ** -23;
const SLICE_MS = 6;

function line(model: Geometry, probe: Probe) {
  const point = [probe.x, probe.y, probe.z].map((value, i) => (value - model.center[i]!) / model.radius);
  const extent = model.dimensions.map((length) => length / (2 * model.radius));
  const axis = "xyz".indexOf(probe.axis);

  if (!point.every((value, i) => Math.abs(value) <= extent[i]!)) return;

  return {
    point,
    axis,
    origin: probe[probe.axis],
    u: (axis + 1) % 3,
    v: (axis + 2) % 3,
    tolerance: extent.map((value) => value * EPSILON),
    onSurface: false,
    low: -Infinity,
    high: Infinity,
    parallelLow: -Infinity,
    parallelHigh: Infinity,
  };
}

type Line = NonNullable<ReturnType<typeof line>>;

// A face parallel to the line projects to a segment. Clip its edges in the
// other plane and keep only overlaps that might hide a nearer, isolated hit.
function coplanar(ray: Line, positions: Float32Array, a: number, b: number, c: number, side: number) {
  let low = Infinity;
  let high = -Infinity;
  const { point, axis } = ray;
  let start = c;
  let end = a;

  for (let i = 0; i < 3; i++) {
    const x = positions[start + side]! - point[side]!;
    const y = positions[end + side]! - point[side]!;
    const depth = positions[start + axis]! - point[axis]!;
    const delta = positions[end + axis]! - positions[start + axis]!;
    start = end;
    end = i === 0 ? b : c;

    if (Math.abs(x) > ray.tolerance[side]! && x * y >= 0) continue;
    const hit = x * y < 0 ? depth + delta * (x / (x - y)) : depth;
    low = Math.min(low, hit);
    high = Math.max(high, hit);
  }

  if (high < -ray.tolerance[axis]!) ray.parallelLow = Math.max(ray.parallelLow, high);
  else if (low > ray.tolerance[axis]!) ray.parallelHigh = Math.min(ray.parallelHigh, low);
  else ray.onSurface = true;
}

function intersect(ray: Line, p: Float32Array, a: number, b: number, c: number) {
  const { point, axis, u, v, tolerance } = ray;
  const au = p[a + u]! - point[u]!;
  const bu = p[b + u]! - point[u]!;
  const cu = p[c + u]! - point[u]!;

  if (Math.min(au, bu, cu) > tolerance[u]! || Math.max(au, bu, cu) < -tolerance[u]!) return;
  const av = p[a + v]! - point[v]!;
  const bv = p[b + v]! - point[v]!;
  const cv = p[c + v]! - point[v]!;

  if (Math.min(av, bv, cv) > tolerance[v]! || Math.max(av, bv, cv) < -tolerance[v]!) return;

  // Signed projected areas are barycentric weights. Include shared edges and
  // either winding. Repeated hits are harmless when keeping just the nearest.
  const wa = bu * cv - bv * cu;
  const wb = cu * av - cv * au;
  const wc = au * bv - av * bu;
  const area = wa + wb + wc;
  const width = Math.max(Math.abs(au), Math.abs(bu), Math.abs(cu));
  const height = Math.max(Math.abs(av), Math.abs(bv), Math.abs(cv));
  const parallel = Math.abs(area) <= Number.EPSILON * width * height * 8;
  const margin = parallel ? width * tolerance[v]! + height * tolerance[u]! : EPSILON * Math.abs(area);

  if (Math.min(wa, wb, wc) < -margin && Math.max(wa, wb, wc) > margin) return;
  const dtB = p[b + axis]! - p[a + axis]!;
  const dtC = p[c + axis]! - p[a + axis]!;
  const normalU = (p[b + v]! - p[a + v]!) * dtC - (p[c + v]! - p[a + v]!) * dtB;
  const normalV = (p[c + u]! - p[a + u]!) * dtB - (p[b + u]! - p[a + u]!) * dtC;

  if (parallel) {
    // Discard triangles with zero area in all three projections.
    if (normalU || normalV) coplanar(ray, p, a, b, c, width > height ? u : v);

    return;
  }

  const hit = p[a + axis]! - point[axis]! + (wb * dtB + wc * dtC) / area;

  // On a steep face, rounding in either projected coordinate also affects depth.
  const error =
    tolerance[axis]! + (Math.abs(normalU) * tolerance[u]! + Math.abs(normalV) * tolerance[v]!) / Math.abs(area);

  if (hit < -error) ray.low = Math.max(ray.low, hit);
  else if (hit > error) ray.high = Math.min(ray.high, hit);
  else ray.onSurface = true;
}

/** Keep only the nearest hits. Cancellation discards every partial measurement. */
export async function measureSpans(
  model: Geometry,
  probes: readonly Probe[],
  signal: AbortSignal,
): Promise<(Span | undefined)[]> {
  if (signal.aborted) return probes.map(() => undefined);
  const lines = probes.map((probe) => line(model, probe));
  const active = lines.filter((ray) => ray !== undefined);
  const { positions, indices, radius } = model;
  const count = indices?.length ?? positions.length / 3;
  let deadline = performance.now() + SLICE_MS;

  for (let i = 0; i < count && active.length; i += 3) {
    if (i % (3 * 2048) === 0 && performance.now() >= deadline) {
      if ("scheduler" in globalThis && "yield" in scheduler) await scheduler.yield();
      else await new Promise<void>((resolve) => setTimeout(resolve, 0));

      if (signal.aborted) return probes.map(() => undefined);
      deadline = performance.now() + SLICE_MS;
    }

    const a = indices ? indices[i]! * 3 : i * 3;
    const b = indices ? indices[i + 1]! * 3 : a + 3;
    const c = indices ? indices[i + 2]! * 3 : a + 6;

    for (let j = active.length - 1; j >= 0; j--) {
      const ray = active[j]!;
      intersect(ray, positions, a, b, c);

      if (ray.onSurface) active.splice(j, 1);
    }
  }

  return lines.map((ray) => {
    // Missing hits tie their corresponding parallel limit at infinity.
    if (!ray || ray.onSurface || ray.parallelLow >= ray.low || ray.parallelHigh <= ray.high) return undefined;

    return { low: ray.origin + ray.low * radius, high: ray.origin + ray.high * radius };
  });
}
