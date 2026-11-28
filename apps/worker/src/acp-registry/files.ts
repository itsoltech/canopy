import { lstat, mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { RegistryError } from "./manifest.ts";

export async function installedFile(root: string, path: string) {
  const rel = relative(root, await realpath(path));
  const info = await stat(path);

  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !info.isFile() || !info.size)
    throw new RegistryError("An ACP installation file is missing or outside its installation.");

  return info;
}

export function statIfPresent(path: string) {
  return lstat(path).catch((error) => {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  });
}

export async function subdirectory(root: string, components: string[]) {
  let directory = root;

  for (const part of components) {
    directory = join(directory, part);
    await mkdir(directory, { mode: 0o700, recursive: true });

    if (!(await lstat(directory)).isDirectory())
      throw new RegistryError("The ACP install location is not a directory.");
  }

  return directory;
}

// A crashed process can leave private staging files. A live install has a ten-minute deadline.
export async function cleanStaging(parent: string) {
  for (const name of await readdir(parent)) {
    if (!/^\.stage-[a-zA-Z0-9]{6}$/.test(name)) continue;
    const path = join(parent, name);

    const info = await statIfPresent(path);

    if (info && Date.now() - info.mtimeMs > 24 * 60 * 60_000) await rm(path, { recursive: true, force: true });
  }
}
