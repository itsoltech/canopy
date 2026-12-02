import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { tempDirs } from "@canopy/testing";
import { z } from "zod";
import { showMacDesktopPointer } from "./desktop-pointer-macos.ts";

const temporary = tempDirs();
const live = process.platform === "darwin" && process.env["CANOPY_LIVE"] === "1";

const targetWindow = z.object({
  windowId: z.string(),
  processInstance: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
});

test.skipIf(!live)(
  "macOS shows the native pointer over the requested point while the target keeps focus",
  async () => {
    const binary = join(temporary("canopy-pointer-window-"), "window");
    const source = join(import.meta.dir, "fixtures/desktop-pointer-window.m");

    const build = Bun.spawnSync(
      [
        "/usr/bin/clang",
        "-fobjc-arc",
        source,
        "-framework",
        "AppKit",
        "-framework",
        "Foundation",
        "-framework",
        "CoreGraphics",
        "-o",
        binary,
      ],
      { timeout: 60_000 },
    );

    if (!build.success) throw new Error(build.stderr.toString());

    const fixture = spawn(binary, { stdio: ["ignore", "pipe", "inherit"], timeout: 25_000, killSignal: "SIGKILL" });
    const exited = once(fixture, "close");
    const lines = createInterface({ input: fixture.stdout })[Symbol.asyncIterator]();
    const controller = new AbortController();
    let rendering: Promise<void> | undefined;

    try {
      const ready = await lines.next();

      if (ready.done || !fixture.pid) throw new Error("Missing focused target window");
      const target = targetWindow.parse(JSON.parse(ready.value));
      rendering = showMacDesktopPointer(
        {
          ...target,
          pid: fixture.pid,
          x: 120 / target.width,
          y: 208 / target.height,
          click: true,
          style: {
            fill: "#008cff",
            accent: "#008cff",
            rim: "#000000",
            size: 1,
            ripple: true,
            travelMinMs: 0,
            travelMaxMs: 0,
          },
        },
        controller.signal,
      );
      const [status] = await Promise.all([exited, rendering]);
      expect(status).toEqual([0, null]);
    } finally {
      controller.abort();
      fixture.kill();
      await Promise.allSettled([exited, rendering]);
    }
  },
  90_000,
);
