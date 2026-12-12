import type { GLTFParser } from "three/addons/loaders/GLTFLoader.js";
import { Schema as S } from "effect";
import { check, MAX_TRIANGLES, ModelLimit } from "../geometry.ts";
import { MAX_GEOMETRY_BYTES, MAX_IMAGES, MAX_NODES } from "./import-assets.ts";

// Check the fields that drive allocations before Three.js resolves dependencies.
// The loader keeps its complete document, including material and animation extensions.
const index = S.Int.check(S.isGreaterThanOrEqualTo(0));
const optional = S.optionalKey;
const meshopt = optional(S.Struct({ count: index, byteStride: index }));

const view = S.Struct({
  byteLength: index,
  byteStride: optional(index),
  extensions: optional(S.Struct({ EXT_meshopt_compression: meshopt, KHR_meshopt_compression: meshopt })),
});

const accessor = S.Struct({
  type: S.String,
  count: index,
  sparse: optional(S.Struct({ count: index })),
});

const mesh = S.Struct({
  primitives: S.Array(
    S.Struct({
      attributes: S.Struct({ POSITION: index }),
      indices: optional(index),
      mode: optional(index),
      targets: optional(S.Array(S.ObjectKeyword)),
    }),
  ),
});

const node = S.Struct({
  mesh: optional(index),
  children: optional(S.Array(index)),
  extensions: optional(
    S.Struct({ EXT_mesh_gpu_instancing: optional(S.Struct({ attributes: S.Record(S.String, index) })) }),
  ),
});

const document = S.Struct({
  buffers: optional(S.Array(S.Struct({ uri: optional(S.String), byteLength: index }))),
  images: optional(S.Array(S.Struct({ uri: optional(S.String), bufferView: optional(index) }))),
  bufferViews: optional(S.Array(view)),
  accessors: optional(S.Array(accessor)),
  nodes: S.Array(node),
  meshes: S.Array(mesh),
  scenes: S.Array(S.Struct({ nodes: optional(S.Array(index)) })),
  skins: optional(S.Array(S.Struct({ joints: S.Array(index) }))),
  animations: optional(S.Array(S.Struct({ channels: S.Array(S.ObjectKeyword) }))),
  textures: optional(S.Array(S.ObjectKeyword)),
  materials: optional(S.Array(S.ObjectKeyword)),
  extensionsUsed: optional(S.Array(S.String)),
});

type Document = typeof document.Type;

const widths = new Map([
  ["SCALAR", 1],
  ["VEC2", 2],
  ["VEC3", 3],
  ["VEC4", 4],
  ["MAT2", 4],
  ["MAT3", 9],
  ["MAT4", 16],
]);

function checkBuffers(json: Document) {
  let views = 0;
  let attributes = 0;

  for (const entry of json.bufferViews ?? []) {
    views += entry.byteLength;

    if (views > MAX_GEOMETRY_BYTES) throw new ModelLimit();
    check((entry.byteStride ?? 0) <= 252);

    for (const packed of Object.values(entry.extensions ?? {})) {
      check(packed.byteStride > 0 && packed.byteStride <= 256);
      check(packed.count * packed.byteStride === entry.byteLength);
    }
  }

  for (const entry of json.accessors ?? []) {
    const width = widths.get(entry.type);
    check(width !== undefined && entry.count > 0 && (entry.sparse?.count ?? 0) <= entry.count);
    attributes += entry.count * width! * 4;

    if (attributes > MAX_GEOMETRY_BYTES) throw new ModelLimit();
  }
}

function checkNodes(json: Document) {
  const parents = new Set<number>();
  const visited = new Set<number>();
  const accessors = json.accessors ?? [];
  let draws = 0;
  let elements = 0;
  let instances = 0;

  function visit(id: number, depth: number) {
    if (depth > 256) throw new ModelLimit();
    check(!visited.has(id));
    visited.add(id);

    for (const child of json.nodes[id]!.children ?? []) visit(child, depth + 1);
  }

  for (const entry of json.nodes) {
    for (const child of entry.children ?? []) {
      check(!parents.has(child) && child < json.nodes.length);
      parents.add(child);
    }

    if (entry.mesh === undefined) continue;
    const attrs = entry.extensions?.EXT_mesh_gpu_instancing?.attributes;
    const counts = Object.values(attrs ?? {}).map((id) => accessors[id]!.count);
    const copies = counts[0] ?? 1;
    check(counts.every((count) => count === copies));

    for (const primitive of json.meshes[entry.mesh]!.primitives) {
      const vertices = accessors[primitive.attributes.POSITION]!.count;
      const count = primitive.indices === undefined ? vertices : accessors[primitive.indices]!.count;
      // Triangle strips and fans expand into individual triangles.
      const expanded = primitive.mode === 5 || primitive.mode === 6 ? Math.max(count - 2, 0) * 3 : count;
      elements += expanded * copies;
      instances += copies;

      if (elements > MAX_TRIANGLES * 3 || instances > 100_000 || ++draws > MAX_NODES) throw new ModelLimit();

      if (vertices > MAX_TRIANGLES * 3 || (primitive.targets?.length ?? 0) > 128) throw new ModelLimit();
    }
  }

  for (let id = 0; id < json.nodes.length; id++) if (!parents.has(id)) visit(id, 0);
  check(visited.size === json.nodes.length);
}

export function checkGltf(parser: GLTFParser) {
  const json = S.decodeUnknownSync(document)(parser.json);

  if (
    json.nodes.length > MAX_NODES ||
    json.meshes.length > MAX_NODES ||
    json.scenes.length > 128 ||
    (json.buffers?.length ?? 0) > 256 ||
    (json.images?.length ?? 0) > MAX_IMAGES ||
    (json.textures?.length ?? 0) > MAX_IMAGES ||
    (json.materials?.length ?? 0) > 512 ||
    (json.animations?.length ?? 0) > 256 ||
    (json.animations ?? []).reduce((sum, clip) => sum + clip.channels.length, 0) > 20_000 ||
    (json.skins ?? []).reduce((sum, skin) => sum + skin.joints.length, 0) > 8192
  )
    throw new ModelLimit();

  checkBuffers(json);
  checkNodes(json);

  return json;
}
