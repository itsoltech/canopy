import { chmodSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/** Signed bundles can contain non-writable directories. Never traverse or chmod bundle symlinks during cleanup. */
export function removeArtifactDirectory(path: string) {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    makeRemovable(path);
    rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
  }
}

function makeRemovable(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });

  if (!info || info.isSymbolicLink()) return;

  if (info.isDirectory()) {
    chmodSync(path, 0o700);

    for (const name of readdirSync(path)) makeRemovable(join(path, name));
  } else if (process.platform === "win32" && info.isFile() && info.nlink === 1) chmodSync(path, 0o600);
}
