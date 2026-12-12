import { MAX_TRIANGLES, type Geometry, type SurfaceSlot } from "./geometry.ts";

export const MAX_COORDINATES = MAX_TRIANGLES * 3;

// Geometry is still usable for CAD when optional material channels are missing.
export class FaceStyles {
  slots = new Uint8Array();
  corners = new Uint32Array();

  private reserve(count: number, corners: boolean) {
    if (count > this.slots.length) {
      const capacity = Math.min(MAX_TRIANGLES, Math.max(128, count, this.slots.length * 2));
      const next = new Uint8Array(capacity);
      next.set(this.slots);
      this.slots = next;
    }

    if (corners && count * 3 > this.corners.length) {
      const next = new Uint32Array(this.slots.length * 3);
      next.set(this.corners);
      this.corners = next;
    }
  }

  set(face: number, slot: number, a?: number, b?: number, c?: number) {
    if (!slot) return;
    this.reserve(face + 1, a !== undefined);
    this.slots[face] = slot;

    if (a !== undefined) {
      this.corners[face * 3] = a;
      this.corners[face * 3 + 1] = b ?? a;
      this.corners[face * 3 + 2] = c ?? a;
    }
  }

  copy(source: FaceStyles, start: number, end: number, offset: number) {
    if (start >= source.slots.length || start === end) return;
    const count = Math.min(end, source.slots.length) - start;
    this.reserve(offset + count, start * 3 < source.corners.length);
    this.slots.set(source.slots.subarray(start, end), offset);

    if (start * 3 < source.corners.length) this.corners.set(source.corners.subarray(start * 3, end * 3), offset * 3);
  }

  finish(count: number) {
    this.reserve(count, this.corners.length > 0);

    return {
      faces: this.slots.subarray(0, count),
      ...(this.corners.length && { corners: this.corners.subarray(0, count * 3) }),
    };
  }
}

/** Keep UV and material indices independent of the indexed positions used by measurements. */
export class SurfaceBuilder {
  readonly slots: SurfaceSlot[] = [{ kind: "plain" }];
  readonly libraries: string[] = [];
  readonly faces = new FaceStyles();
  coordinates = 0;
  private uv = new Float32Array();

  slot(value: SurfaceSlot) {
    if (this.slots.length >= 256) return 0;

    return this.slots.push(value) - 1;
  }

  coordinate(u: number, v: number) {
    const index = this.coordinates++ * 2;

    if (index >= MAX_COORDINATES * 2) return;

    if (index === this.uv.length) {
      const next = new Float32Array(Math.min(MAX_COORDINATES * 2, Math.max(256, index * 2)));
      next.set(this.uv);
      this.uv = next;
    }

    this.uv[index] = Number.isFinite(Math.fround(u)) ? u : 0;
    this.uv[index + 1] = Number.isFinite(Math.fround(v)) ? v : 0;
  }

  finish(model: Geometry, faces = this.faces) {
    if (!model.indices || !faces.slots.length) return model;
    const entries = faces.finish(model.indices.length / 3);
    const mapped = this.slots.some((slot) => slot.kind === "texture" || (slot.kind === "obj" && slot.mapped));
    model.surface = {
      libraries: this.libraries,
      slots: this.slots,
      ...entries,
      ...(mapped && { uv: this.uv.subarray(0, this.coordinates * 2) }),
    };

    return model;
  }
}
