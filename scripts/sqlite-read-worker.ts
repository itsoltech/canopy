import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { buildProgress } from "../packages/db/src/sqlite-client/worker/build-progress.ts";

// Bundle the worker independently. A Blob entry works both inside Bun's compiled
// filesystem and in the desktop sidecar without looking up repository paths.
export async function sqliteReadWorkerPlugin(target: string): Promise<Bun.BunPlugin> {
  const directory = mkdtempSync(join(tmpdir(), "canopy-build-read-worker-"));

  try {
    const library = await buildProgress(directory, target);
    const bytes = Buffer.from(await Bun.file(library).arrayBuffer());
    const digest = createHash("sha256").update(bytes).digest("hex");

    const result = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../packages/db/src/sqlite-client/worker/entry.ts")],
      target: "bun",
      minify: true,
    });

    if (!result.success || result.outputs.length !== 1)
      throw new AggregateError(result.logs, "SQLite read worker build failed");
    const source = await result.outputs[0]!.text();

    return {
      name: "canopy-sqlite-read-worker",
      setup(build) {
        build.onLoad({ filter: /[/\\]sqlite-client[/\\]worker[/\\]asset\.ts$/ }, () => ({
          loader: "js",
          contents: `import {join} from "node:path";
export const progressKey = () => ${JSON.stringify(digest)};
export const workerEntry = () => URL.createObjectURL(new Blob([${JSON.stringify(source)}], {type:"text/javascript"}));
export const writeProgress = (directory) => Bun.write(join(directory, ${JSON.stringify(basename(library))}), Buffer.from(${JSON.stringify(bytes.toString("base64"))}, "base64"));`,
        }));
      },
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
