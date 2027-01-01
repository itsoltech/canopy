import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DoubleSide,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  RepeatWrapping,
  Sphere,
  SRGBColorSpace,
  Vector3,
  type MeshBasicMaterialParameters,
  type Texture,
} from "three";
import { ModelLimit, type SurfaceSlot } from "./geometry.ts";
import { SceneAssets } from "./scene/import-assets.ts";
import type { Resource } from "./scene/types.ts";
import type { Diffuse, StyledModel } from "./static-materials.ts";

function wrapping(style: string) {
  if (style === "mirror") return MirroredRepeatWrapping;

  return style === "wrap" ? RepeatWrapping : ClampToEdgeWrapping;
}

function textureLoader(assets: SceneAssets, resource: Resource) {
  const textures = new Map<string, Texture | null>();

  return async (slot: SurfaceSlot, diffuse?: Diffuse) => {
    const embedded = slot.kind === "texture" ? slot.bytes : undefined;
    const path = slot.kind === "texture" ? slot.path : slot.kind === "obj" && slot.mapped ? diffuse?.map : undefined;

    if (!path || (slot.kind === "texture" && !embedded)) return null;
    const u = slot.kind === "texture" ? slot.wrapU : "wrap";
    const v = slot.kind === "texture" ? slot.wrapV : "wrap";
    const key = u + ":" + v + ":" + path;
    const known = textures.get(key);

    if (known !== undefined) return known;

    try {
      // Share the scene loader's image validation, aggregate count and pixel limits.
      const texture = await assets.texture(
        () => (embedded ? Promise.resolve(embedded) : resource(path)),
        (bytes) => assets.bitmap(bytes, true),
      );

      texture.colorSpace = SRGBColorSpace;
      texture.wrapS = wrapping(u);
      texture.wrapT = wrapping(v);
      textures.set(key, texture);

      return texture;
    } catch (cause) {
      if (cause instanceof ModelLimit) throw cause;
      assets.signal.throwIfAborted();
      textures.set(key, null);

      return null;
    }
  };
}

function groupedFaces(model: StyledModel, geometry: BufferGeometry) {
  const { faces, slots } = model.surface;
  const offsets = new Uint32Array(slots.length);
  const used: SurfaceSlot[] = [];

  for (let i = 0; i < faces.length; i++) offsets[faces[i]!]! += 3;
  let start = 0;

  for (let i = 0; i < slots.length; i++) {
    const count = offsets[i]!;

    if (count) {
      geometry.addGroup(start, count, used.length);
      used.push(slots[i]!);
    }

    offsets[i] = start;
    start += count;
  }

  return { offsets, used };
}

// WebGL interpolates vertex colours in linear light. Retain the precision of dark sRGB shades.
const channels = Uint16Array.from({ length: 256 }, (_, i) =>
  Math.round(new Color().setRGB(i / 255, 0, 0, SRGBColorSpace).r * 65535),
);

/** Group even interleaved faces in one pass. Expand only this optional render buffer at UV/colour seams. */
async function attributes(
  model: StyledModel,
  geometry: BufferGeometry,
  offsets: Uint32Array,
  mapped: boolean,
  colored: boolean,
  signal: AbortSignal,
) {
  const { positions, indices, surface } = model;
  geometry.boundingSphere = new Sphere(new Vector3(), 1);
  const reordered = mapped || colored ? undefined : new Uint32Array(indices.length);
  const points = reordered ? positions : new Float32Array(indices.length * 3);
  const uv = mapped ? new Float32Array(indices.length * 2) : undefined;
  const colors = colored ? new Uint16Array(indices.length * 4) : undefined;
  let transparent = false;
  let deadline = performance.now() + 6;

  for (let face = 0; face < surface.faces.length; face++) {
    if (face % 4096 === 0 && performance.now() >= deadline) {
      if ("scheduler" in globalThis && "yield" in scheduler) await scheduler.yield();
      else await new Promise<void>((resolve) => setTimeout(resolve, 0));

      signal.throwIfAborted();
      deadline = performance.now() + 6;
    }

    const slot = surface.faces[face]!;
    const color = surface.slots[slot]!.kind === "color";

    for (let j = face * 3; j < face * 3 + 3; j++) {
      const out = offsets[slot]!++;

      if (reordered) {
        reordered[out] = indices[j]!;
        continue;
      }

      const start = indices[j]! * 3;
      points[out * 3] = positions[start]!;
      points[out * 3 + 1] = positions[start + 1]!;
      points[out * 3 + 2] = positions[start + 2]!;
      const corner = surface.corners![j]!;

      if (colors && color) {
        colors[out * 4] = channels[corner >>> 24]!;
        colors[out * 4 + 1] = channels[(corner >>> 16) & 255]!;
        colors[out * 4 + 2] = channels[(corner >>> 8) & 255]!;
        colors[out * 4 + 3] = (corner & 255) * 257;
        transparent ||= (corner & 255) !== 255;
      } else if (uv && surface.uv) {
        uv[out * 2] = surface.uv[corner * 2]!;
        uv[out * 2 + 1] = surface.uv[corner * 2 + 1]!;
      }
    }
  }

  geometry.setAttribute("position", new BufferAttribute(points, 3));

  if (reordered) geometry.setIndex(new BufferAttribute(reordered, 1));

  if (uv) geometry.setAttribute("uv", new BufferAttribute(uv, 2));

  if (colors) geometry.setAttribute("color", new BufferAttribute(colors, 4, true));

  return transparent;
}

export async function buildMaterials(
  model: StyledModel,
  library: Map<string, Diffuse>,
  resource: Resource,
  signal: AbortSignal,
) {
  const assets = new SceneAssets(resource, signal);
  const load = textureLoader(assets, resource);
  const lit: MeshStandardMaterial[] = [];
  const unlit: MeshBasicMaterial[] = [];
  let tinted = false;
  let colored = false;
  let mapped = false;

  try {
    const geometry = assets.pool.keep(new BufferGeometry());
    const { offsets, used } = groupedFaces(model, geometry);

    for (const slot of used) {
      const diffuse = slot.kind === "obj" ? library.get(slot.name) : undefined;
      const map = await load(slot, diffuse);
      signal.throwIfAborted();
      const vertexColors = slot.kind === "color";
      const color = new Color(vertexColors || map ? 0xffffff : 0x7bb5cb);

      if (diffuse?.color) color.setRGB(...diffuse.color, SRGBColorSpace);
      colored ||= vertexColors;
      mapped ||= !!map;
      tinted ||= !!diffuse?.color;

      const options = {
        color,
        map,
        vertexColors,
        side: DoubleSide,
        alphaTest: map ? 0.01 : 0,
      } satisfies MeshBasicMaterialParameters;

      lit.push(assets.pool.keep(new MeshStandardMaterial({ ...options, flatShading: true, roughness: 0.69 })));
      unlit.push(assets.pool.keep(new MeshBasicMaterial(options)));
    }

    if (!colored && !mapped && !tinted) {
      assets.pool.dispose();

      return;
    }

    if (await attributes(model, geometry, offsets, mapped, colored, signal)) {
      for (const material of [...lit, ...unlit]) {
        if (material.vertexColors) material.transparent = true;
      }
    }

    return { geometry, lit, unlit, warning: [...assets.warnings].join(" "), dispose: assets.pool.dispose };
  } catch (cause) {
    assets.pool.dispose();
    throw cause;
  }
}
