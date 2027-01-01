import { ModelLimit, type Geometry, type SurfaceData } from "./geometry.ts";
import type { Resource } from "./scene/types.ts";

export type Diffuse = { color?: [number, number, number]; map?: string };

function localPath(value: string) {
  const path = value
    .replace(/^["']|["']$/g, "")
    .replaceAll("%20", " ")
    .replaceAll("\\ ", " ")
    .replaceAll("\\", "/");

  if (!path || path.length > 1024 || /[:?#%]/.test(path)) return;
  const segments = path.split("/");

  if (segments.includes("") || segments.includes("..")) return;

  return segments.filter((part) => part !== ".").join("/");
}

function texturePath(value: string) {
  const words = value.split(/\s+/);
  let i = 0;

  // Skip common map options before the (possibly quoted, space-containing) filename.
  while (words[i]?.startsWith("-")) {
    const option = words[i++]!;

    if (option === "-o" || option === "-s" || option === "-t") {
      for (let j = 0; j < 3 && Number.isFinite(Number(words[i])); j++) i++;
    } else i += option === "-mm" ? 2 : 1;
  }

  const path = localPath(words.slice(i).join(" "));

  if (path && /\.(?:png|jpe?g|webp|avif|bmp)$/i.test(path)) return path;
}

function readLibrary(bytes: Uint8Array, directory: string, names: Set<string>, materials: Map<string, Diffuse>) {
  let current: Diffuse | undefined;
  const text = new TextDecoder().decode(bytes);

  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    const content = line.split("#", 1)[0]!.trim();
    const separator = content.search(/\s/);

    if (separator < 0) continue;
    const tag = content.slice(0, separator).toLowerCase();
    const value = content.slice(separator).trim();

    if (tag === "newmtl") {
      current = names.has(value) ? {} : undefined;

      if (current) materials.set(value, current);
    } else if (current && tag === "kd") {
      const [r, g, b] = value.split(/\s+/, 3).map(Number);

      if (r !== undefined && g !== undefined && b !== undefined && [r, g, b].every((n) => n >= 0 && n <= 1))
        current.color = [r, g, b];
    } else if (current && tag === "map_kd" && value.length <= 2048) {
      const path = texturePath(value);

      if (path) current.map = directory + path;
    }
  }
}

async function libraries(surface: SurfaceData, resource: Resource, signal: AbortSignal) {
  const names = new Set(surface.slots.flatMap((slot) => (slot.kind === "obj" ? [slot.name] : [])));
  const materials = new Map<string, Diffuse>();
  let remaining = 2 * 1024 * 1024;

  for (const raw of surface.libraries) {
    const path = localPath(raw);

    if (!path) continue;
    let bytes: Uint8Array;

    try {
      bytes = await resource(path);
    } catch (cause) {
      signal.throwIfAborted();

      if (cause instanceof ModelLimit) throw cause;
      continue;
    }

    signal.throwIfAborted();
    remaining -= bytes.byteLength;

    if (remaining < 0) throw new ModelLimit();
    readLibrary(bytes, path.slice(0, path.lastIndexOf("/") + 1), names, materials);
  }

  return materials;
}

export type StyledModel = Geometry & Required<Pick<Geometry, "indices" | "surface">>;

export function hasMaterials(model: Geometry): model is StyledModel {
  return !!model.indices && !!model.surface;
}

export async function loadMaterials(model: Geometry, resource: Resource, signal: AbortSignal) {
  if (!hasMaterials(model)) return;
  signal.throwIfAborted();
  const materials = await libraries(model.surface, resource, signal);
  const { buildMaterials } = await import("./static-render.ts");
  signal.throwIfAborted();

  return buildMaterials(model, materials, resource, signal);
}

export type StaticMaterials = NonNullable<Awaited<ReturnType<typeof loadMaterials>>>;
