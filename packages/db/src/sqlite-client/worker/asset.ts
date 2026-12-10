import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildProgress } from "./build-progress.ts";

// The release plugin provides these same operations using the target artifact.
export function progressKey() {
  const hash = createHash("sha256");

  for (const name of ["progress.c", "build-progress.ts"]) hash.update(readFileSync(join(import.meta.dir, name)));
  hash.update(readFileSync(require.resolve("sqlite-source/package.json")));

  return hash.digest("hex");
}

export const workerEntry = () => new URL("./entry.ts", import.meta.url).href;
export const writeProgress = (directory: string, signal: AbortSignal) => buildProgress(directory, undefined, signal);
