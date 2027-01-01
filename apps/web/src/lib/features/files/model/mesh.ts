import { Earcut } from "three/src/extras/Earcut.js";
import { check, coordinate, geometry, MAX_TRIANGLES, MeshBuilder, ModelLimit } from "./geometry.ts";
import { MAX_COORDINATES, SurfaceBuilder } from "./static-properties.ts";

function* lines(bytes: Uint8Array) {
  const decoder = new TextDecoder();
  let start = 0;

  for (let i = 0; i <= bytes.length; i++) {
    if (i - start > 256 * 1024) throw new ModelLimit();

    if (i < bytes.length && bytes[i] !== 10 && bytes[i] !== 13) continue;
    const line = decoder.decode(bytes.subarray(start, i)).trim();
    start = i + 1;

    if (line) yield line;
  }
}

function objIndex(token: string, count: number) {
  const slash = token.indexOf("/");
  const index = Number(slash < 0 ? token : token.slice(0, slash));
  const result = index < 0 ? count + index : index - 1;
  check(Number.isInteger(result) && result >= 0 && result < count);

  return result;
}

function uvIndex(token: string, count: number) {
  const slash = token.indexOf("/");

  if (slash < 0) return;
  const end = token.indexOf("/", slash + 1);
  const index = Number(token.slice(slash + 1, end < 0 ? undefined : end));
  const result = index < 0 ? count + index : index - 1;

  if (Number.isInteger(result) && result >= 0 && result < count && result < MAX_COORDINATES) return result;
}

class ObjSurface extends SurfaceBuilder {
  private materials = new Map<string, number>();
  private current = "";
  private solid: number | undefined;
  private mapped: number | undefined;

  library(paths: string) {
    for (const path of paths.split(/(?<=\.mtl["']?)\s+/i)) {
      if (this.libraries.length >= 8) return;
      const name = path.replace(/^["']|["']$/g, "").replaceAll("\\ ", " ");

      if (name.length <= 1024 && /\.mtl$/i.test(name) && !this.libraries.includes(name)) this.libraries.push(name);
    }
  }

  material(name: string) {
    this.current = name.length <= 512 ? name : "";
    this.solid = this.mapped = undefined;
  }

  private resolve(mapped: boolean) {
    const key = Number(mapped) + this.current;
    const known = this.materials.get(key);

    if (known) return known;
    const slot = this.slot({ kind: "obj", name: this.current, mapped });

    if (slot) this.materials.set(key, slot);

    return slot;
  }

  triangle(face: number, a: string, b: string, c: string) {
    if (!this.current) return;
    const x = uvIndex(a, this.coordinates);
    const y = uvIndex(b, this.coordinates);
    const z = uvIndex(c, this.coordinates);

    if (x === undefined || y === undefined || z === undefined) {
      this.solid ??= this.resolve(false);
      this.faces.set(face, this.solid);
    } else {
      this.mapped ??= this.resolve(true);
      this.faces.set(face, this.mapped, x, y, z);
    }
  }
}

/** Project onto the plane with the largest signed area so concave faces keep their outline. */
function polygon(mesh: MeshBuilder, surface: ObjSurface, fields: string[]) {
  if (fields.length > 4097) throw new ModelLimit();
  const ids = fields.slice(1).map((token) => objIndex(token, mesh.vertices));

  if (ids.at(-1) === ids[0]) ids.pop();
  const { points } = mesh;
  const normal = [0, 0, 0];

  for (let i = 0; i < ids.length; i++) {
    const a = ids[i]! * 3;
    const b = ids[(i + 1) % ids.length]! * 3;

    for (let axis = 0; axis < 3; axis++) {
      const u = (axis + 1) % 3;
      const v = (axis + 2) % 3;
      normal[axis] = normal[axis]! + (points[a + u]! - points[b + u]!) * (points[a + v]! + points[b + v]!);
    }
  }

  const area = normal.map(Math.abs);
  const dominant = area.indexOf(Math.max(...area));
  const u = (dominant + 1) % 3;
  const v = (dominant + 2) % 3;
  const plane: number[] = [];

  for (const id of ids) plane.push(points[id * 3 + u]!, points[id * 3 + v]!);
  const indices = Earcut.triangulate(plane);
  check(indices.length > 0);

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!;
    const b = indices[i + 1]!;
    const c = indices[i + 2]!;
    mesh.triangle(ids[a]!, ids[b]!, ids[c]!);
    surface.triangle(mesh.triangles - 1, fields[a + 1]!, fields[b + 1]!, fields[c + 1]!);
  }
}

/** Record material references only. The worker never follows a library or texture path. */
export function obj(bytes: Uint8Array) {
  const mesh = new MeshBuilder();
  const surface = new ObjSurface();

  for (const line of lines(bytes)) {
    if (!/^(?:[vf]|vt|mtllib|usemtl)\s/.test(line)) continue;
    const content = line.split("#", 1)[0]!.trimEnd();

    if (content.startsWith("mtllib")) {
      surface.library(content.slice(6).trim());
      continue;
    }

    if (content.startsWith("usemtl")) {
      surface.material(content.slice(6).trim());
      continue;
    }

    const fields = content.split(/\s+/);

    if (fields[0] === "vt") {
      surface.coordinate(Number(fields[1]), Number(fields[2]));
      continue;
    }

    check(fields.length >= 4);

    if (fields[0] === "v") {
      mesh.vertex(coordinate(fields[1]), coordinate(fields[2]), coordinate(fields[3]));
      continue;
    }

    if (fields.length === 4) {
      mesh.triangle(
        objIndex(fields[1]!, mesh.vertices),
        objIndex(fields[2]!, mesh.vertices),
        objIndex(fields[3]!, mesh.vertices),
      );
      surface.triangle(mesh.triangles - 1, fields[1]!, fields[2]!, fields[3]!);
    } else polygon(mesh, surface, fields);
  }

  const result = mesh.finish();

  return surface.libraries.length ? surface.finish(result) : result;
}

function asciiStl(bytes: Uint8Array) {
  const mesh = new MeshBuilder();
  let facet = false;
  let start = 0;

  for (const line of lines(bytes)) {
    const [tag, x, y, z] = line.split(/\s+/, 4);

    switch (tag?.toLowerCase()) {
      case "facet":
        check(!facet);
        start = mesh.vertices;
        facet = true;
        break;
      case "vertex":
        check(facet && mesh.vertices < start + 3);
        mesh.vertex(coordinate(x), coordinate(y), coordinate(z));
        break;
      case "endfacet":
        check(facet && mesh.vertices === start + 3);
        mesh.triangle(start, start + 1, start + 2);
        facet = false;
        break;
    }
  }

  check(!facet);

  return mesh.finish();
}

export function stl(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? data.getUint32(80, true) : 0;

  // A binary STL can also start with "solid". Each little-endian facet takes exactly 50 bytes.
  if (!count || 84 + 50 * count !== bytes.length) {
    check(/^\s*solid\b/i.test(new TextDecoder().decode(bytes.subarray(0, 256))));

    return asciiStl(bytes);
  }

  if (count > MAX_TRIANGLES) throw new ModelLimit();
  const positions = new Float32Array(count * 9);

  for (let i = 0; i < count; i++) {
    const offset = 84 + 50 * i + 12;

    for (let j = 0; j < 9; j++) positions[i * 9 + j] = data.getFloat32(offset + j * 4, true);
  }

  return geometry(positions);
}
