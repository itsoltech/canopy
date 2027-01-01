import { unzlibSync } from "fflate";
import { check, MAX_TRIANGLES, ModelLimit } from "../geometry.ts";
import { MAX_GEOMETRY_BYTES, MAX_IMAGES, MAX_NODES } from "./import-assets.ts";

const binaryHeader = "Kaydara FBX Binary  \0";
const decoder = new TextDecoder();
const MAX_VALUES = 16_000_000;

const arraySize = new Map([
  ["b", 1],
  ["c", 1],
  ["i", 4],
  ["l", 8],
  ["f", 4],
  ["d", 8],
]);

const scalarSize = new Map([
  ["C", 1],
  ["Y", 2],
  ["I", 4],
  ["L", 8],
  ["F", 4],
  ["D", 8],
]);

class Budget {
  private records = 0;
  private models = 0;
  private textures = 0;
  private triangles = 0;
  private frames = 0;
  private shapes = 0;
  private corners = 0;
  private values = 0;

  record(name: string) {
    if (++this.records > 200_000) throw new ModelLimit();

    if (name === "Model" && ++this.models > MAX_NODES) throw new ModelLimit();

    if (name === "Texture" && ++this.textures > MAX_IMAGES) throw new ModelLimit();
  }

  shape() {
    this.shapes++;
  }

  finish() {
    // Each sparse blend shape becomes a dense, unindexed position array.
    // Allow headroom for files where shapes apply to only part of the model.
    if (this.triangles * this.shapes * 9 * Float32Array.BYTES_PER_ELEMENT > MAX_GEOMETRY_BYTES * 3)
      throw new ModelLimit();
  }

  reserve(count: number) {
    this.values += count;

    if (this.values > MAX_VALUES) throw new ModelLimit();
  }

  corner(value: number) {
    if (++this.corners > 4096) throw new ModelLimit();

    if (value >= 0) return;
    this.triangles += Math.max(this.corners - 2, 0);

    if (this.triangles > MAX_TRIANGLES) throw new ModelLimit();
    this.corners = 0;
  }

  key(value: number, prev: number) {
    // FBXLoader subdivides rotations into steps of at most 180 degrees.
    check(Number.isFinite(value));
    this.frames += Math.max(1, Math.ceil(Math.abs(value - prev) / 180));

    if (this.frames > 2_000_000) throw new ModelLimit();
  }
}

type Video = { path?: string; relative?: string; content?: Uint8Array<ArrayBuffer> };

class BinaryFbx {
  private readonly budget = new Budget();
  private readonly data: DataView;
  private readonly wide: boolean;
  private offset = 27;
  private copy?: Uint8Array<ArrayBuffer>;
  readonly images = new Map<string, Uint8Array<ArrayBuffer>>();

  constructor(private readonly bytes: Uint8Array<ArrayBuffer>) {
    this.data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.wide = this.data.getUint32(23, true) >= 7500;
  }

  private take(count: number) {
    const start = this.offset;
    this.offset += count;
    check(this.offset <= this.data.byteLength);

    return start;
  }

  private uint(wide = false) {
    return wide ? Number(this.data.getBigUint64(this.take(8), true)) : this.data.getUint32(this.take(4), true);
  }

  private string(start: number, length: number) {
    const data = this.bytes.subarray(start, start + length);
    const end = data.indexOf(0);

    return decoder.decode(end === -1 ? data : data.subarray(0, end));
  }

  private array(name: string, type: string, size: number) {
    const count = this.uint();
    const encoding = this.uint();
    const length = this.uint();
    this.budget.reserve(count);
    const expected = count * size;
    check(encoding === 1 || (encoding === 0 && length === expected));
    const start = this.take(length);
    const raw = this.bytes.subarray(start, start + length);
    // Verify the real inflated length in a bounded buffer before handing the
    // stream to FBXLoader, whose internal inflater grows without a limit.
    const decoded = encoding === 0 ? raw : unzlibSync(raw, { out: new Uint8Array(expected + 1) });
    check(decoded.length === expected);
    const values = new DataView(decoded.buffer, decoded.byteOffset, decoded.byteLength);

    if (name === "PolygonVertexIndex") {
      check(type === "i");

      for (let i = 0; i < count; i++) this.budget.corner(values.getInt32(i * 4, true));
    } else if (name === "KeyValueFloat") {
      check(type === "f" || type === "d");
      let previous = 0;

      for (let i = 0; i < count; i++) {
        const value = type === "f" ? values.getFloat32(i * 4, true) : values.getFloat64(i * 8, true);
        this.budget.key(value, i ? previous : value);
        previous = value;
      }
    }
  }

  private property(name: string, video: Video) {
    const typeAt = this.take(1);
    const type = String.fromCharCode(this.data.getUint8(typeAt));
    const scalar = scalarSize.get(type);
    const size = arraySize.get(type);

    if (scalar) {
      if (name === "Order" || name === "LayerElementUV") {
        check(type === "I");
        const value = this.data.getUint32(this.offset, true);

        if (value > (name === "Order" ? 32 : 7)) throw new ModelLimit();
      }

      this.take(scalar);

      return;
    }

    if (size) return this.array(name, type, size);
    check(type === "R" || type === "S");
    const length = this.uint();
    const start = this.take(length);

    if (name === "Geometry" && length === 5 && this.string(start, length) === "Shape") {
      this.budget.shape();
    } else if (name === "Content" && type === "R" && length) {
      // FBXLoader creates object URLs even for unreferenced videos. Keep the
      // payload separately and present it with an empty, NUL-terminated string.
      video.content = this.bytes.subarray(start, start + length);
      this.copy ??= new Uint8Array(this.bytes);
      this.copy[typeAt] = 83; // S
      this.copy[start] = 0;
    } else if (name === "Filename" || name === "RelativeFilename") {
      if (length > 4096) throw new ModelLimit();
      const path = this.string(start, length).replaceAll("\\", "/");

      if (name === "RelativeFilename") video.relative = path;
      else video.path = path;

      // Preserve relative subdirectories. The loader strips Windows prefixes.
      for (let i = start; i < start + length; i++) {
        if (this.bytes[i] !== 92) continue;
        this.copy ??= new Uint8Array(this.bytes);
        this.copy[i] = 47;
      }
    }
  }

  private record(bound: number, depth: number, parent: Video) {
    if (depth > 64) throw new ModelLimit();
    const end = this.uint(this.wide);
    const count = this.uint(this.wide);
    const length = this.uint(this.wide);
    const size = this.data.getUint8(this.take(1));
    const name = this.string(this.take(size), size);

    if (!end) return;
    this.budget.record(name);
    this.budget.reserve(count);
    const stop = this.offset + length;
    check(stop <= end && end <= bound);

    for (let i = 0; i < count; i++) this.property(name, parent);
    check(this.offset === stop);
    const child: Video = {};

    while (this.offset < end) this.record(end, depth + 1, child);
    check(this.offset === end);

    if (name === "Video" && child.content) {
      const key = child.relative || child.path;

      if (key) {
        check(!this.images.has(key));
        this.images.set(key, child.content);
      }
    }
  }

  read() {
    // Match FBXLoader's 160-byte footer and alignment allowance.
    while (this.offset + 176 < this.bytes.length) this.record(this.bytes.length, 0, {});

    this.budget.finish();

    return { bytes: this.copy ?? this.bytes, images: this.images };
  }
}

function asciiFbx(bytes: Uint8Array<ArrayBuffer>) {
  const budget = new Budget();
  const text = decoder.decode(bytes);
  let name = "";
  let previous: number | undefined;
  let lines = 0;

  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    if (++lines > 500_000) throw new ModelLimit();
    const field = /^\s*(\w+):/.exec(line)?.[1];

    if (field && field !== "a") {
      budget.record(field);
      name = field;
      previous = undefined;

      if (field === "Geometry" && /"Shape"\s*\{/.test(line)) budget.shape();

      if (field === "Order" || field === "LayerElementUV") {
        const value = parseInt(line.slice(line.indexOf(":") + 1));

        if (value > (field === "Order" ? 32 : 7)) throw new ModelLimit();
      }

      continue;
    }

    if (field !== "a" && !/^[+\d.-]/.test(line)) continue;
    const values = line.slice(line.indexOf(":") + 1);

    let count = 1;

    for (let i = 0; i < values.length; i++) if (values.charCodeAt(i) === 44) count++;
    budget.reserve(count);

    if (name !== "PolygonVertexIndex" && name !== "KeyValueFloat") continue;

    for (const [token] of values.matchAll(/[^,]+/g)) {
      if (name === "PolygonVertexIndex") budget.corner(Number(token));

      if (name === "KeyValueFloat") {
        const value = Number(token);
        budget.key(value, previous ?? value);
        previous = value;
      }
    }
  }

  budget.finish();
  const paths = text.replace(/^[ \t]*(?:RelativeFilename|Filename):[^\r\n]*/gm, (line) => line.replaceAll("\\", "/"));

  return {
    bytes: text === paths ? bytes : new TextEncoder().encode(paths),
    images: new Map<string, Uint8Array<ArrayBuffer>>(),
  };
}

export function inspectFbx(bytes: Uint8Array<ArrayBuffer>) {
  return decoder.decode(bytes.subarray(0, binaryHeader.length)) === binaryHeader
    ? new BinaryFbx(bytes).read()
    : asciiFbx(bytes);
}
