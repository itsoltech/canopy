import type { PrintProject } from "./print-project.ts";
import type { modelFormat } from "@canopy/domain/thread-files";

export type Format = NonNullable<ReturnType<typeof modelFormat>>;

export type StaticFormat = "stl" | "obj" | "3mf";

export type SurfaceSlot =
  | { kind: "plain" }
  | { kind: "color" }
  | { kind: "obj"; name: string; mapped: boolean }
  | { kind: "texture"; path: string; wrapU: string; wrapV: string; bytes?: Uint8Array<ArrayBuffer> };

export type SurfaceData = {
  libraries: string[];
  slots: SurfaceSlot[];
  faces: Uint8Array<ArrayBuffer>;
  // One value per triangle corner, either a UV table index or a packed 3MF RGBA colour.
  corners?: Uint32Array<ArrayBuffer>;
  uv?: Float32Array<ArrayBuffer>;
};

export interface Geometry {
  positions: Float32Array<ArrayBuffer>;
  indices?: Uint32Array<ArrayBuffer>;
  dimensions: number[];
  center: number[];
  radius: number;
  unit: string;
  sourceText?: string;
  surface?: SurfaceData;
  project?: PrintProject;
}

export function geometryBuffers(model: Geometry) {
  const buffers = new Set([model.positions.buffer]);

  if (model.indices) buffers.add(model.indices.buffer);
  const surface = model.surface;

  if (surface) {
    buffers.add(surface.faces.buffer);

    if (surface.corners) buffers.add(surface.corners.buffer);

    if (surface.uv) buffers.add(surface.uv.buffer);

    for (const slot of surface.slots) {
      if (slot.kind === "texture" && slot.bytes) buffers.add(slot.bytes.buffer);
    }
  }

  return [...buffers];
}

export function geometryBytes(model: Geometry) {
  let bytes = (model.sourceText?.length ?? 0) * 2;

  if (model.project) bytes += JSON.stringify(model.project).length * 2;

  for (const buffer of geometryBuffers(model)) bytes += buffer.byteLength;

  if (model.surface) {
    for (const path of model.surface.libraries) bytes += path.length * 2;

    for (const slot of model.surface.slots) {
      if (slot.kind === "obj") bytes += slot.name.length * 2;

      if (slot.kind === "texture") bytes += (slot.path.length + slot.wrapU.length + slot.wrapV.length) * 2;
    }
  }

  return bytes;
}

export type ModelSource = {
  format: StaticFormat;
  size: number;
  src: string;
  revision: string;
  sourceLimit: number;
  bytes?: Uint8Array;
};

export type PreviewReply = Geometry | { error: "limit" | "invalid" | "transfer" };

export const MAX_TRIANGLES = 1_350_000;
const MAX_VERTICES = 1_500_000;

export class ModelLimit extends Error {}

export function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Invalid geometry");
}

export function coordinate(value: string | undefined) {
  check(Boolean(value?.trim()));
  const n = Number(value);
  check(Number.isFinite(n));

  return n;
}

/** Grow packed triples only as needed. Never allocate from an unchecked file count. */
export class MeshBuilder {
  points = new Float32Array(384);
  faces = new Uint32Array(384);
  vertices = 0;
  triangles = 0;

  vertex(x: number, y: number, z: number) {
    if (this.vertices >= MAX_VERTICES) throw new ModelLimit();
    const i = this.vertices++ * 3;

    if (i === this.points.length) {
      const next = new Float32Array(Math.min(i * 2, MAX_VERTICES * 3));
      next.set(this.points);
      this.points = next;
    }

    this.points[i] = x;
    this.points[i + 1] = y;
    this.points[i + 2] = z;
  }

  triangle(a: number, b: number, c: number) {
    if (this.triangles >= MAX_TRIANGLES) throw new ModelLimit();
    const i = this.triangles++ * 3;

    if (i === this.faces.length) {
      const next = new Uint32Array(Math.min(i * 2, MAX_TRIANGLES * 3));
      next.set(this.faces);
      this.faces = next;
    }

    this.faces[i] = a;
    this.faces[i + 1] = b;
    this.faces[i + 2] = c;
  }

  finish(unit = "") {
    return geometry(this.points.subarray(0, this.vertices * 3), this.faces.subarray(0, this.triangles * 3), unit);
  }
}

/** Measure referenced vertices only, then center and normalize so the camera has a fixed depth range. */
export function geometry(
  positions: Float32Array<ArrayBuffer>,
  indices?: Uint32Array<ArrayBuffer>,
  unit = "",
): Geometry {
  const count = indices?.length ?? positions.length / 3;
  check(count > 0 && count % 3 === 0);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];

  for (let i = 0; i < count; i++) {
    const start = (indices ? indices[i]! : i) * 3;

    for (let axis = 0; axis < 3; axis++) {
      const n = positions[start + axis]!;
      check(Number.isFinite(n));
      low[axis] = Math.min(low[axis]!, n);
      high[axis] = Math.max(high[axis]!, n);
    }
  }

  const dimensions = high.map((value, i) => value - low[i]!);
  const center = high.map((value, i) => (value + low[i]!) / 2);
  let squaredRadius = 0;

  for (let i = 0; i < count; i++) {
    const start = (indices ? indices[i]! : i) * 3;
    const dx = positions[start]! - center[0]!;
    const dy = positions[start + 1]! - center[1]!;
    const dz = positions[start + 2]! - center[2]!;
    squaredRadius = Math.max(squaredRadius, dx * dx + dy * dy + dz * dz);
  }

  const radius = Math.sqrt(squaredRadius);
  check(radius > 0);

  for (let i = 0; i < positions.length; i++) positions[i] = (positions[i]! - center[i % 3]!) / radius;

  return { positions, ...(indices && { indices }), dimensions, center, radius, unit };
}
