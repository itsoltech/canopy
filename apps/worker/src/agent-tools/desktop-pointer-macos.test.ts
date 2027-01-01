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
  "macOS marks only the verified window while the target keeps focus",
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
    let rendering: ReturnType<typeof showMacDesktopPointer>;

    try {
      const ready = await lines.next();

      if (ready.done || !fixture.pid) throw new Error("Missing focused target window");
      const target = targetWindow.parse(JSON.parse(ready.value));
      rendering = showMacDesktopPointer(
        { id: target.windowId, pid: fixture.pid, process_instance: target.processInstance },
        {
          width: target.width,
          height: target.height,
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
        "inherit",
      );

      if (!rendering) throw new Error("Missing renderer for the focused AppKit window");

      const covered = await Promise.race([
        lines.next(),
        rendering.closed.then(() => {
          throw new Error("The macOS renderer exited before the fixture saw the window indicator");
        }),
      ]);

      expect(covered.value).toBe("covered");
      rendering.update(null);
      rendering.update();
      const [status] = await Promise.all([exited, rendering.closed]);
      expect(status).toEqual([0, null]);
    } finally {
      rendering?.close();
      fixture.kill();
      await Promise.allSettled([exited, rendering?.closed]);
    }
  },
  90_000,
);
