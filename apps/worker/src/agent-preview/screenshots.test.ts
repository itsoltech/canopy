import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { AgentPreviewInputSchema, AgentTool } from "@canopy/contracts";
import sharp from "sharp";
import { executable } from "../agent-tools/fixtures.test-support.ts";
import { toolEnvironment } from "../agent-tools/paths.ts";
import { eventually, previewFixture } from "./fixtures.test-support.ts";
import { jpegFrame } from "./frames.ts";
import { PreviewRuntime } from "./runtime.ts";
import { screenshotPreview } from "./screenshots.ts";
import type { PreviewUpdate } from "./types.ts";

test("Desktop frame coordinates match the window inside asymmetric screenshot shadows", async () => {
  const content = await sharp({ create: { width: 96, height: 52, channels: 4, background: "#306699" } })
    .png()
    .toBuffer();

  const padded = await sharp(content)
    .extend({ left: 9, right: 11, top: 4, bottom: 16, background: { r: 0, g: 0, b: 0, alpha: 0.2 } })
    .png()
    .toBuffer();

  const geometry = { windowWidth: 48, windowHeight: 26, scaleFactor: 2 };
  const expected = await jpegFrame(content, geometry);
  const cropped = await jpegFrame(padded, geometry);
  expect(cropped.windowAligned).toBe(true);
  expect(cropped.data).toEqual(expected.data);

  // A translucent window can have a smaller opaque interior than its actual frame.
  const uncertain = await jpegFrame(padded, { ...geometry, windowWidth: 50 });
  expect(uncertain).toMatchObject({ windowAligned: false, width: 116, height: 72 });
});

async function captureFixture(frameLimit = Infinity) {
  const f = await previewFixture();
  const abort = new AbortController();
  const cache = process.platform === "darwin" ? join(f.dir, "Library", "Caches") : join(f.dir, "cache");
  const unavailableTemp = join(f.dir, "unavailable-temp");
  writeFileSync(unavailableTemp, "not a directory");

  const env = { ...toolEnvironment(f.env), XDG_CACHE_HOME: cache, LOCALAPPDATA: cache, TMPDIR: unavailableTemp };

  const runtime = new PreviewRuntime(
    {
      scope: f.scope,
      executable: f.path(AgentTool.DESKTOP),
      env,
      useDevice: (_signal, work) => work(),
      redact: (detail) => detail,
    },
    abort.signal,
  );

  const updates: PreviewUpdate[] = [];
  let frames = 0;

  const backend = screenshotPreview({
    runtime,
    signal: abort.signal,
    waitForCapacity: async (signal) => signal.throwIfAborted(),
    emit(update) {
      updates.push(update);

      // Stop before another capture can reuse the file while the test inspects it.
      if (update.state === "frame" && ++frames === frameLimit) abort.abort();
    },
  });

  const path = () =>
    f
      .calls()
      .find((call) => call.command === "screenshot")
      ?.args.at(-1) ?? "";

  return { ...f, abort, cache, backend, updates, capturePath: path };
}

test("screenshot adapter captures with unavailable temp storage and only removes its private cache directory", async () => {
  const f = await captureFixture(2);
  const sibling = join(f.cache, "canopy", "agent-preview", "other-session");
  mkdirSync(sibling, { recursive: true });
  writeFileSync(join(sibling, "frame.png"), "another session");

  try {
    await f.backend.start();
    await eventually(() => f.updates.filter((v) => v.state === "frame").length >= 2);
    const path = f.capturePath();
    expect(path.startsWith(join(f.cache, "canopy", "agent-preview", "capture-"))).toBe(true);

    if (process.platform !== "win32") expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    expect(existsSync(path)).toBe(false);
    expect(
      new Set(
        f
          .calls()
          .filter((v) => v.command === "screenshot")
          .map((v) => v.args.at(-1)),
      ).size,
    ).toBe(1);
    expect(f.updates.find((v) => v.state === "frame")?.mimeType).toBe("image/jpeg");
    expect(f.updates.some((v) => v.state === "error")).toBe(false);
  } finally {
    f.abort.abort();
    await f.backend.close();
  }

  expect(existsSync(dirname(f.capturePath()))).toBe(false);
  expect(readFileSync(join(sibling, "frame.png"), "utf8")).toBe("another session");
});

test("zero-sized Desktop window bounds preserve frames and prevent pointer input without valid geometry", async () => {
  const f = await captureFixture();

  const editor = {
    id: "editor",
    title: "Document",
    app_name: "Editor",
    is_focused: true,
    bounds: { x: 40, y: 50, width: 800, height: 400 },
  };

  const zeroBounds = { x: 0, y: 0, width: 0, height: 0 };
  const helper = { ...editor, id: "helper", title: "Helper", is_focused: false, bounds: zeroBounds };
  f.update({ windows: [editor, helper] });

  try {
    await f.backend.start();
    await eventually(() => f.updates.some((update) => update.state === "frame"));
    expect(f.updates.find((update) => update.state === "frame")).toMatchObject({
      targetId: "editor",
      viewportWidth: 800,
      viewportHeight: 400,
    });

    f.update({ windows: [{ ...editor, bounds: zeroBounds }, helper] });
    const down = create(AgentPreviewInputSchema, { kind: "pointer-down", x: 0.5, y: 0.5 });
    const up = create(AgentPreviewInputSchema, { kind: "pointer-up", x: 0.5, y: 0.5 });
    await expect(f.backend.input([down, up], "owner")).rejects.toThrow("no global coordinates");
    expect(f.calls().some((call) => call.command === "mouse-click")).toBe(false);

    await eventually(() => f.updates.some((update) => update.state === "frame" && update.viewportWidth === 1200));
    expect(f.updates.some((update) => update.state === "error")).toBe(false);
  } finally {
    f.abort.abort();
    await f.backend.close();
  }
});

test.each(["command", "image"])("screenshot adapter removes a partial capture after %s failure", async (failure) => {
  const f = await captureFixture();
  executable(
    f.path(AgentTool.DESKTOP),
    `
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args.includes("screenshot")) {
  appendFileSync(${JSON.stringify(join(f.dir, "preview-log.jsonl"))}, JSON.stringify({args, command:"screenshot", event:"start"})+"\\n");
  writeFileSync(args.at(-1), "partial image");
  console.log(JSON.stringify(${JSON.stringify(
    failure === "command"
      ? { ok: false, error: "capture failed after writing" }
      : { ok: true, data: { width: 1200, height: 600 } },
  )}));
} else console.log(JSON.stringify({ok:true, data:[{id:"window-1", title:"Document", app_name:"Editor", is_focused:true, bounds:{x:0,y:0,width:1200,height:600}}]}));
`,
  );

  try {
    await f.backend.start();
    await eventually(() => f.updates.some((v) => v.state === "error"));
    expect(f.capturePath()).not.toBe("");
    expect(existsSync(f.capturePath())).toBe(false);
    expect(readdirSync(dirname(f.capturePath()))).toEqual([]);
    expect(f.updates.some((v) => v.state === "frame")).toBe(false);
  } finally {
    f.abort.abort();
    await f.backend.close();
  }

  expect(existsSync(dirname(f.capturePath()))).toBe(false);
});

test("catalog-only screenshot adapter allocates no capture storage", async () => {
  const f = await captureFixture();
  f.update({ windows: [] });

  try {
    await f.backend.start();
    expect(f.updates.some((v) => v.state === "ready")).toBe(true);
    expect(existsSync(f.cache)).toBe(false);
    expect(f.capturePath()).toBe("");
  } finally {
    f.abort.abort();
    await f.backend.close();
  }
});
