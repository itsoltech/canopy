import { resolve } from "node:path";
import { isStandalone, serviceSnippet } from "@canopy/updater";

/** How this worker is started again: the standalone binary itself (bun build --compile), else Bun with the source entry. */
export function workerCommand(): readonly [string, ...string[]] {
  const compiled = import.meta.dir.includes("$bunfs") || import.meta.dir.includes("~BUN");

  return compiled ? [process.execPath] : [process.execPath, resolve(import.meta.dir, "main.ts")];
}

/** Snippets contain paths only; credentials stay in worker.json. No automatic service installation. */
export function workerServiceSnippet(
  platform: string,
  configPath: string,
  entrypoint = isStandalone() ? "" : resolve(import.meta.dir, "main.ts"),
  bunPath = process.execPath,
): string {
  return serviceSnippet("worker", platform, bunPath, [
    ...(entrypoint ? [entrypoint] : []),
    "--config",
    resolve(configPath),
  ]);
}
