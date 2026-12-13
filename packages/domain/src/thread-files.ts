import { FileResolution } from "@canopy/contracts";

export const THREAD_FILE_DOWNLOAD_CHUNK_BYTES = 1024 * 1024;
export const FILE_EDIT_BYTES = 400 * 1024;

export const MODEL_PREVIEW_BYTES = 100 * 1024 * 1024;

/** Only siblings and descendants of an exact workspace model can supply buffers, materials or textures. */
export function modelResourcePath(base: string, name: string) {
  if (!validExactThreadFilePath(base) || name.length > 4096 || /%(?:2f|5c)/i.test(name)) return;
  const relative = decodeURIComponent(name).replace(/^\.\//, "");

  if (!/\.(?:bin|mtl|png|jpe?g|webp|avif|bmp|tga|ktx2|dds)$/i.test(relative)) return;
  const path = base.slice(0, base.lastIndexOf("/") + 1) + relative;

  return validExactThreadFilePath(path) ? path : undefined;
}

const modelFormats = ["stl", "obj", "3mf", "glb", "gltf", "fbx"] as const;

export function modelFormat(path: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();

  return modelFormats.find((format) => format === extension);
}

export function streamModel(path: string, size: bigint): boolean {
  return size > BigInt(FILE_EDIT_BYTES) && Boolean(modelFormat(path));
}

/** An explicit link to one file under the thread's current working directory. */
export const isExactThreadFilePath = (path: string): boolean => path.startsWith("./");

export function validExactThreadFilePath(path: string): boolean {
  return (
    isExactThreadFilePath(path) &&
    path.length <= 4096 &&
    !/[\\:#<>|?*"\p{Cc}\p{Bidi_Control}]/u.test(path) &&
    path
      .slice(2)
      .split("/")
      .every(
        (part) => part.trim() === part && part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git",
      )
  );
}

/** An absolute path on any worker OS: POSIX `/…`, `~`, a Windows drive `C:\…` / `C:/…` or a UNC `\\…`. */
export const isAbsoluteFilePath = (path: string): boolean =>
  path.startsWith("/") ||
  path === "~" ||
  /^~[\\/]/.test(path) ||
  /^[A-Za-z]:[\\/]/.test(path) ||
  path.startsWith("\\\\");

/**
 * A path an agent wrote, resolved against the thread's directory on the worker (whose OS may differ from this
 * one): absolute paths stay as they are, relative ones join the directory with its own separator.
 */
export function joinThreadPath(cwd: string, path: string): string {
  const trimmed = path.trim();

  if (!trimmed || isAbsoluteFilePath(trimmed)) return trimmed;
  const windows = /^[A-Za-z]:[\\/]/.test(cwd) || cwd.startsWith("\\\\");
  const sep = windows ? "\\" : "/";
  const relative = trimmed.replace(/^\.[\\/]/, "").replace(/[\\/]/g, sep);

  return `${cwd.replace(/[\\/]+$/, "")}${sep}${relative}`;
}

/** Shared by both viewers. A lookup miss does not mean a previously opened file disappeared. */
export function fileLookupMessage(name: string, resolution: FileResolution): string {
  switch (resolution) {
    case FileResolution.NOT_FOUND:
      return `Couldn't find ${name} in this workspace.`;
    case FileResolution.DELETED:
      return `${name} is no longer at this path. Check whether it was moved or deleted.`;
    case FileResolution.AMBIGUOUS:
      return "Several files match this name. Choose a path to open.";
    default:
      return "";
  }
}
