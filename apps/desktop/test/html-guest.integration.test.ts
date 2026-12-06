import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tempDirs } from "@canopy/testing";

const tempDirectory = tempDirs();

test.skipIf(process.env["CANOPY_LIVE"] !== "1")(
  "desktop attaches interactive HTML only to its authorized native guest",
  async () => {
    const directory = tempDirectory("canopy-html-guest-");
    const dist = join(directory, "dist");
    await mkdir(dist);
    await writeFile(join(directory, "package.json"), JSON.stringify({ main: "dist/main.cjs" }));

    for (const [name, source] of [
      ["main", "../src/main.ts"],
      ["desktop-main", "./html-guest.fixture.ts"],
      ["preload", "../src/preload.ts"],
      ["html-preload", "../src/html-preload.ts"],
      ["html-compile-worker", "../src/html-compile-worker.ts"],
      ["html-viewer-process", "../src/html-viewer-process.ts"],
    ] as const) {
      const result = await Bun.build({
        entrypoints: [resolve(import.meta.dir, source)],
        outdir: dist,
        naming: `${name}.cjs`,
        format: "cjs",
        target: "node",
        external: ["electron"],
      });

      if (!result.success) throw new AggregateError(result.logs, "Could not build Electron HTML guest fixture");
    }

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("<!doctype html><body style='margin:0'>", { headers: { "content-type": "text/html" } }),
    });

    try {
      // SAFETY: Outside Electron, its npm package exports the executable path.
      const electron = require("electron") as string;

      const child = Bun.spawn(
        [electron, ...(process.platform === "linux" ? ["--ozone-platform=headless", "--disable-gpu"] : []), directory],
        {
          env: { ...process.env, CANOPY_TEST_HTML_ORIGIN: server.url.origin },
          stdout: "inherit",
          stderr: "inherit",
        },
      );

      const timeout = setTimeout(() => child.kill("SIGKILL"), 35_000);

      try {
        expect(await child.exited, "Electron HTML guest verification failed").toBe(0);
      } finally {
        clearTimeout(timeout);
      }
    } finally {
      await server.stop(true);
    }
  },
  60_000,
);
