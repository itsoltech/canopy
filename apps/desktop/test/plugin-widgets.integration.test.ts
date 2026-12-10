import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tempDirs } from "@canopy/testing";
import { pluginWidgetChannels } from "../src/plugin-widget-channels.ts";

const tempDirectory = tempDirs();

test.skipIf(process.env["CANOPY_LIVE"] !== "1")(
  "desktop widget IPC binds a decoded raster to the owner's current main document",
  async () => {
    const directory = tempDirectory("canopy-plugin-widgets-");
    const dist = join(directory, "dist");
    await mkdir(dist);
    await writeFile(join(directory, "package.json"), JSON.stringify({ main: "dist/main.cjs" }));
    await writeFile(
      join(dist, "fixture-preload.cjs"),
      `const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("widgetFixture", {
  setFrames: (frames) => ipcRenderer.invoke(${JSON.stringify(pluginWidgetChannels.setFrames)}, frames),
  displays: () => ipcRenderer.invoke(${JSON.stringify(pluginWidgetChannels.displays)}),
});`,
    );

    for (const [name, source] of [
      ["main", "./plugin-widgets.fixture.ts"],
      ["plugin-widget-preload", "../src/plugin-widget-preload.ts"],
    ] as const) {
      const result = await Bun.build({
        entrypoints: [resolve(import.meta.dir, source)],
        outdir: dist,
        naming: `${name}.cjs`,
        format: "cjs",
        target: "node",
        external: ["electron"],
      });

      if (!result.success) throw new AggregateError(result.logs, "Could not build Electron widget fixture");
    }

    // SAFETY: Outside the Electron runtime, its npm package exports the executable path.
    const electron = require("electron") as string;

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: ({ url }) =>
        new Response(
          new URL(url).pathname === "/" ? '<!doctype html><iframe src="/frame"></iframe>' : "<!doctype html>",
          {
            headers: { "content-type": "text/html" },
          },
        ),
    });

    try {
      const child = Bun.spawn(
        [electron, ...(process.platform === "linux" ? ["--ozone-platform=headless", "--disable-gpu"] : []), directory],
        {
          env: { ...process.env, CANOPY_TEST_PLUGIN_WIDGET_ORIGIN: server.url.origin },
          stdout: "inherit",
          stderr: "inherit",
        },
      );

      const timeout = setTimeout(() => child.kill("SIGKILL"), 25_000);

      try {
        expect(await child.exited, "Electron widget verification failed").toBe(0);
      } finally {
        clearTimeout(timeout);
      }
    } finally {
      await server.stop(true);
    }
  },
  90_000,
);
