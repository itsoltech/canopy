import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";
import { check, coordinate, MeshBuilder, ModelLimit } from "./geometry.ts";
import { ThreeMFMaterials } from "./static-3mf.ts";

type Attributes = Record<string, string>;

type Instance = { part: string; id: string; matrix: DOMMatrix };

type Part = {
  firstVertex: number;
  firstFace: number;
  endVertex: number;
  endFace: number;
  children: Instance[];
};

const units = new Map([
  ["millimeter", "mm"],
  ["centimeter", "cm"],
  ["meter", "m"],
  ["micron", "µm"],
  ["inch", "in"],
  ["foot", "ft"],
]);

function archive(bytes: Uint8Array) {
  let entries = 0;
  let remaining = 96 * 1024 * 1024;
  const names = new Set<string>();

  const files = unzipSync(bytes, {
    filter({ name, size, originalSize, compression }) {
      if (++entries > 4096) throw new ModelLimit();

      if (!/\.model$/i.test(name) && name !== "_rels/.rels") return false;
      check(!names.has(name) && (compression !== 0 || size === originalSize));
      names.add(name);
      remaining -= originalSize;

      if (remaining < 0 || names.size > 256) throw new ModelLimit();

      return true;
    },
  });

  // Only inflate referenced textures. Their bytes share the existing archive budget.
  function images(paths: Set<string>): ReturnType<typeof unzipSync> {
    try {
      return unzipSync(bytes, {
        filter({ name, size, originalSize, compression }) {
          if (!paths.has(name) || names.has(name) || names.size >= 256 || originalSize > remaining) return false;

          if (compression !== 8 && (compression !== 0 || size !== originalSize)) return false;
          names.add(name);
          remaining -= originalSize;

          return true;
        },
      });
    } catch {
      // A broken texture stream should not discard the validated mesh.
      return {};
    }
  }

  return { files, images };
}

/** Read XML in chunks, without retaining its text or constructing a DOM. */
function xml(bytes: Uint8Array, open: (tag: string, attrs: Attributes) => void, close?: (tag: string) => void) {
  const parser = new SaxesParser({ xmlns: false, position: false });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let depth = 0;

  parser.on("doctype", () => {
    throw new Error("Unexpected document type");
  });
  parser.on("opentag", ({ name, attributes }) => {
    if (++depth > 64) throw new ModelLimit();
    open(name.slice(name.indexOf(":") + 1), attributes);
  });
  parser.on("closetag", ({ name }) => {
    depth--;
    close?.(name.slice(name.indexOf(":") + 1));
  });

  for (let i = 0; i < bytes.length; i += 65536) {
    parser.write(decoder.decode(bytes.subarray(i, i + 65536), { stream: true }));
  }

  parser.write(decoder.decode()).close();
}

function rootPart(files: Record<string, Uint8Array>) {
  const relationships = files["_rels/.rels"];
  let path = "";

  if (relationships)
    xml(relationships, (tag, attrs) => {
      if (tag === "Relationship" && attrs["Type"]?.endsWith("/3dmodel")) {
        check(!path && attrs["TargetMode"] !== "External");
        path = (attrs["Target"] ?? "").replace(/^\/+/, "");
      }
    });

  if (path) return path;
  const models = Object.keys(files).filter((name) => /\.model$/i.test(name));

  return (
    models.find((name) => name.toLowerCase() === "3d/3dmodel.model") ?? (models.length === 1 ? models[0] : undefined)
  );
}

function instance(path: string, attrs: Attributes): Instance {
  const id = attrs["objectid"];
  check(Boolean(id));
  const ref = attrs["p:path"] ?? attrs["path"];
  const part = !ref ? path : ref.startsWith("/") ? ref.slice(1) : path.slice(0, path.lastIndexOf("/") + 1) + ref;
  const matrix = new DOMMatrix();
  const transform = attrs["transform"];

  if (transform) {
    const values = transform.trim().split(/\s+/).map(coordinate);
    check(values.length === 12);
    [
      matrix.m11,
      matrix.m12,
      matrix.m13,
      matrix.m21,
      matrix.m22,
      matrix.m23,
      matrix.m31,
      matrix.m32,
      matrix.m33,
      matrix.m41,
      matrix.m42,
      matrix.m43,
    ] = values;
  }

  return { part, id: id!, matrix };
}

function index(part: Part, value: string | undefined, mesh: MeshBuilder) {
  const n = coordinate(value) + part.firstVertex;
  check(Number.isSafeInteger(n) && n >= part.firstVertex && n < mesh.vertices);

  return n;
}

/** Object IDs are scoped to a model part. Only the root build places objects into the scene. */
export function threeMF(bytes: Uint8Array) {
  const { files, images } = archive(bytes);
  const root = rootPart(files);
  check(Boolean(root && files[root]));
  const source = new MeshBuilder();
  const materials = new ThreeMFMaterials();
  const parts = new Map<string, Map<string, Part>>();
  const build: Instance[] = [];
  let unit = "mm";
  let nodes = 0;

  for (const [path, data] of Object.entries(files)) {
    if (path === "_rels/.rels") continue;
    materials.startPart();
    const objects = new Map<string, Part>();
    parts.set(path, objects);
    let part: Part | undefined;
    let inBuild = false;

    xml(
      data,
      (tag, attrs) => {
        if (tag === "model" && path === root) {
          const name = attrs["unit"] ?? "millimeter";
          check(units.has(name));
          unit = units.get(name)!;
        } else if (tag === "object") {
          if (++nodes > 10000) throw new ModelLimit();
          const id = attrs["id"];
          check(!part && Boolean(id) && !objects.has(id!));
          part = { firstVertex: source.vertices, firstFace: source.triangles, endVertex: 0, endFace: 0, children: [] };
          objects.set(id!, part);
          materials.object(attrs);
        } else if (tag === "vertex" && part) {
          source.vertex(coordinate(attrs["x"]), coordinate(attrs["y"]), coordinate(attrs["z"]));
        } else if (tag === "triangle" && part) {
          source.triangle(
            index(part, attrs["v1"], source),
            index(part, attrs["v2"], source),
            index(part, attrs["v3"], source),
          );
          materials.triangle(source.triangles - 1, attrs);
        } else if (tag === "component" && part) {
          if (++nodes > 10000) throw new ModelLimit();
          part.children.push(instance(path, attrs));
        } else if (tag === "build") {
          inBuild = path === root;
        } else if (tag === "item" && inBuild) {
          if (++nodes > 10000) throw new ModelLimit();
          build.push(instance(path, attrs));
        } else materials.resource(path, tag, attrs);
      },
      (tag) => {
        materials.close(tag);

        if (tag === "object" && part) {
          part.endVertex = source.vertices;
          part.endFace = source.triangles;
          part = undefined;
        }

        if (tag === "build") inBuild = false;
      },
    );
  }

  const output = new MeshBuilder();
  let instances = 0;

  function place(item: Instance, parent: DOMMatrix, depth: number) {
    if (depth > 32 || ++instances > 10000) throw new ModelLimit();
    const part = parts.get(item.part)?.get(item.id);
    check(part !== undefined);
    const matrix = parent.multiply(item.matrix);
    const first = output.triangles;
    copyPart(source, output, part, matrix);
    materials.placed.copy(materials.faces, part.firstFace, part.endFace, first);

    for (const child of part.children) place(child, matrix, depth + 1);
  }

  for (const item of build) place(item, new DOMMatrix(), 0);

  return materials.attach(output.finish(unit), images);
}

function copyPart(source: MeshBuilder, output: MeshBuilder, part: Part, m: DOMMatrix) {
  const offset = output.vertices - part.firstVertex;
  const { points, faces } = source;

  for (let i = part.firstVertex * 3; i < part.endVertex * 3; i += 3) {
    const x = points[i]!;
    const y = points[i + 1]!;
    const z = points[i + 2]!;
    output.vertex(
      x * m.m11 + y * m.m21 + z * m.m31 + m.m41,
      x * m.m12 + y * m.m22 + z * m.m32 + m.m42,
      x * m.m13 + y * m.m23 + z * m.m33 + m.m43,
    );
  }

  for (let i = part.firstFace * 3; i < part.endFace * 3; i += 3) {
    output.triangle(faces[i]! + offset, faces[i + 1]! + offset, faces[i + 2]! + offset);
  }
}
