import { buildProgress } from "./build-progress.ts";

// Release builds replace this module with the bundled worker and target extension.
export async function readWorkerResources(directory: string) {
  return { entry: new URL("./entry.ts", import.meta.url).href, library: await buildProgress(directory) };
}
