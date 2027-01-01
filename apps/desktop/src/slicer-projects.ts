import { lstat, mkdir, mkdtemp, readdir, rmdir, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Schema } from "effect";
import { MODEL_PREVIEW_BYTES } from "@canopy/domain/thread-files";
import { slicerLauncher } from "./slicers.ts";

const validName = Schema.is(
  Schema.String.check(Schema.isMaxLength(4096), Schema.isPattern(/^[^/\\:*?"<>|\p{Cc}\p{Bidi_Control}]+\.3mf$/iu)),
);

const reserved = /^(?:aux|con|prn|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\./i;
const lifetime = 24 * 60 * 60 * 1000;

function projectName(filename: string, bytes: Uint8Array) {
  // Check the ZIP local header without decompressing untrusted project data in main.
  if (
    !validName(filename) ||
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength > MODEL_PREVIEW_BYTES ||
    bytes.byteLength < 30 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 3 ||
    bytes[3] !== 4
  )
    throw new Error("Invalid 3MF project");

  return reserved.test(filename) || Buffer.byteLength(filename) > 120 ? "project.3mf" : filename;
}

// A running slicer can forward the file to an existing instance. Give it time to read the copy
// even when the launcher exits immediately or Canopy restarts.
export async function expireSlicerProjects(root: string) {
  const parent = await lstat(root).catch(() => undefined);

  if (!parent?.isDirectory()) return;
  const cutoff = Date.now() - lifetime;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^project-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
    const directory = join(root, entry.name);

    try {
      const info = await lstat(directory);

      if (!info.isDirectory() || info.mtimeMs > cutoff) continue;
      const files = await readdir(directory, { withFileTypes: true });

      if (files.length === 1 && files[0]?.isFile() && validName(files[0].name)) {
        const path = join(directory, files[0].name);

        // An in-place save changes the file time. A replacement changes the directory time too.
        const file = await lstat(path);

        if (file.isFile() && file.mtimeMs === info.mtimeMs) await unlink(path);
      }

      await rmdir(directory);
    } catch {
      // Leave busy copies and directories with additional files intact.
    }
  }
}

export async function openSlicerProject(
  root: string,
  id: string,
  filename: string,
  bytes: Uint8Array,
  authorize: () => void,
  resolve = slicerLauncher,
) {
  authorize();
  const name = projectName(filename, bytes);
  const launch = await resolve(id);
  let directory: string | undefined;

  try {
    await mkdir(root, { recursive: true, mode: 0o700 });

    if (!(await lstat(root)).isDirectory()) throw new Error("Invalid slicer directory");
    directory = await mkdtemp(join(root, "project-"));
    const path = join(directory, name);
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    // Mark the untouched copy and its containing directory with the same timestamp.
    const stamp = new Date();
    await utimes(path, stamp, stamp);
    await utimes(directory, stamp, stamp);
    authorize();
    await launch(path);
  } catch {
    if (directory) {
      await unlink(join(directory, name)).catch(() => {});
      await rmdir(directory).catch(() => {});
    }

    throw new Error("Could not open the project in the selected slicer");
  }
}
