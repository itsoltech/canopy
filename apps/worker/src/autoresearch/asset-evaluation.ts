import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import type { ResearchAsset, ResearchFiles } from "@canopy/domain/autoresearch";
import { copyAsset, regularEntry, storeDirectory } from "./asset-disk.ts";
import { publishAsset } from "./asset-store.ts";

// A run can change or remove its own inputs without altering another measurement or the content store.
export async function materializeData(
  dataDir: string,
  root: string,
  files: ResearchFiles,
  container: boolean,
  signal: AbortSignal,
) {
  const store = storeDirectory(dataDir, files.scope);
  const data = join(root, "data");
  const created = new Set<string>();

  for (const asset of files.inputs) {
    signal.throwIfAborted();
    let parent = data;

    for (const part of ["", ...asset.path.split("/").slice(0, -1)]) {
      parent = join(parent, part);

      if (created.has(parent)) continue;
      mkdirSync(parent, { mode: 0o700 });

      if (container) chmodSync(parent, 0o755);
      created.add(parent);
    }

    const path = join(data, asset.path);
    const fd = openSync(path, "wx", 0o600);

    try {
      await copyAsset(store, asset, fd, signal);
    } finally {
      closeSync(fd);
    }

    if (container) chmodSync(path, 0o444);
  }

  return data;
}

export async function captureOutputs(
  dataDir: string,
  root: string,
  files: ResearchFiles,
  container: boolean,
  signal: AbortSignal,
) {
  const captured: ResearchAsset[] = [];

  for (const path of files.outputPaths) {
    signal.throwIfAborted();
    const relative = "artifacts/" + path;
    const entry = regularEntry(root, relative);

    // Untouched Docker bind targets have an epoch timestamp, unlike an explicitly written empty file.
    if (!entry || (container && entry.size === 0n && entry.mtimeNs === 0n)) continue;
    const store = storeDirectory(dataDir, files.scope);
    const { digest, bytes } = await publishAsset(store, root, relative, signal);
    captured.push({ path, digest, bytes });
  }

  return JSON.stringify(captured);
}
