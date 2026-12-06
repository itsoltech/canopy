import { app } from "electron";
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import type { ShellMountResult } from "@canopy/domain/visual-shell";
import type { VisualTheme } from "@canopy/domain/visuals";

/** Bounded parsing/hashing runs outside Electron's main event loop. */
export function compileViewer(
  specJson: string,
  title: string,
  theme: VisualTheme,
  signal?: AbortSignal,
): Promise<ShellMountResult> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();

    const worker = new Worker(join(app.getAppPath(), "dist/html-compile-worker.cjs"), {
      workerData: { specJson, title, theme },
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });

    const cancel = (reason: string) => {
      void worker.terminate();
      reject(new Error(reason));
    };

    const abort = () => cancel("HTML compilation cancelled");
    const timeout = setTimeout(() => cancel("HTML compilation timed out"), 10000);

    signal?.addEventListener("abort", abort, { once: true });
    worker.once("message", (result: ShellMountResult) => resolve(result));
    worker.once("error", reject);
    worker.once("exit", () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      // A worker exiting before posting a document must also settle the mount.
      reject(new Error("HTML compilation failed"));
    });
  });
}
