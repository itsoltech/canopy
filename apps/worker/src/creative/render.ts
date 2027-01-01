import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { governNodeSpawn } from "@canopy/process-governor";
import { Option, Schema } from "effect";
import driver from "./remotion-driver.js.txt" with { type: "text" };
import { exited, stopTree } from "./process-tree.ts";
import type { RemotionProject, ScriptRuntime } from "./project.ts";

const positive = Schema.Int.check(Schema.isGreaterThan(0));

const startMessage = Schema.Struct({
  type: Schema.Literal("start"),
  version: Schema.String,
  bundle: Schema.String,
  browser: Schema.optionalKey(Schema.String),
  environment: Schema.Record(Schema.String, Schema.String),
  props: Schema.String,
  composition: Schema.Struct({
    id: Schema.String,
    fps: Schema.Finite,
    width: positive,
    height: positive,
    durationInFrames: positive,
  }),
  from: Schema.Int,
  to: positive,
});

const decodeMessage = Schema.decodeUnknownOption(
  Schema.Union([startMessage, Schema.Struct({ type: Schema.Literal("progress"), percent: Schema.Finite })]),
);

/** The bundle and composition Remotion resolved. It can hold values from .env, so never print it. */
export type RenderStart = typeof startMessage.Type;

export interface RenderRequest {
  readonly project: RemotionProject;
  readonly runtime: ScriptRuntime;
  readonly entry: string;
  readonly composition: string;
  readonly video: string;
  readonly temporary: string;
  readonly scale: number;
  /** End is exclusive. Without it the render runs to the last frame. */
  readonly range?: { readonly from: number; readonly to?: number };
  readonly props?: string;
  readonly browser?: string;
  readonly beforeSpawn?: () => void;
}

function renderArgs(request: RenderRequest): string[] {
  const { range, props, browser } = request;

  return [
    request.entry,
    request.composition,
    request.video,
    "--codec=h264",
    "--pixel-format=yuv420p",
    "--image-format=jpeg",
    "--every-nth-frame=1",
    "--log=warn",
    "--quiet",
    `--scale=${request.scale}`,
    ...(range ? [`--frames=${range.from}-${range.to === undefined ? "" : range.to - 1}`] : []),
    ...(props ? [`--props=${props}`] : []),
    ...(browser ? [`--browser-executable=${browser}`] : []),
    // A preview favors a fast encode over a small file. It is not a production render of the project.
    "--optional-x264-preset=veryfast",
    "--optional-hardware-acceleration=disable",
  ];
}

/** The end of Remotion's output, for the error message. */
class OutputTail {
  #text = "";

  add(chunk: Buffer) {
    this.#text = (this.#text + chunk.toString()).slice(-16_384);
  }

  read() {
    return this.#text.trim();
  }
}

export async function renderVideo(
  request: RenderRequest,
  signal: AbortSignal,
  onStart: (start: RenderStart) => void,
  onProgress: (percent: number) => void,
): Promise<RenderStart> {
  signal.throwIfAborted();
  const script = join(request.temporary, "driver.cjs");
  await writeFile(script, driver, { mode: 0o600, flag: "wx" });
  const { command, env } = request.runtime;

  const child = governNodeSpawn("harness", () => {
    signal.throwIfAborted();
    request.beforeSpawn?.();

    return spawn(command, [script, request.project.cliPackage, ...renderArgs(request)], {
      cwd: request.project.root,
      // Bundles, frames and browser profiles stay in one folder that is always deleted.
      env: {
        ...process.env,
        ...env,
        TMPDIR: request.temporary,
        TEMP: request.temporary,
        TMP: request.temporary,
        CANOPY_CREATIVE_TMP: request.temporary,
        NO_COLOR: "1",
      },
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
  });

  const closed = exited(child);
  const output = new OutputTail();
  let start: RenderStart | undefined;
  child.stdout?.on("data", (chunk: Buffer) => output.add(chunk));
  child.stderr?.on("data", (chunk: Buffer) => output.add(chunk));
  child.on("message", (raw) => {
    const message = Option.getOrUndefined(decodeMessage(raw));

    if (message?.type === "progress") onProgress(message.percent);
    else if (message) {
      start = message;
      onStart(message);
    }
  });

  let stopping: Promise<void> | undefined;

  const stop = () => {
    stopping ??= stopTree(child, closed);
  };

  signal.addEventListener("abort", stop, { once: true });

  try {
    const code = await closed;
    await stopping;
    signal.throwIfAborted();

    if (code !== 0) throw new Error(output.read() || `Remotion stopped with exit code ${code}.`);

    if (!start) throw new Error(`Remotion ${request.project.version} cannot create a Creative preview.`);

    return start;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
