import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CreativeLayer } from "@canopy/domain/creative-preview";
import { governNodeSpawn, terminateProcessTree } from "@canopy/process-governor";
import { Schema } from "effect";
import { BrowserPipe } from "./browser-pipe.ts";
import { serveBundle } from "./bundle-server.ts";
import observer from "./commit-observer.js.txt" with { type: "text" };
import { JsxSources, relativePath } from "./jsx-sources.ts";
import { layerName } from "./layer-name.ts";
import page from "./layer-page.js.txt" with { type: "text" };
import trace from "./layer-sources.js.txt" with { type: "text" };
import { exited } from "./process-tree.ts";
import type { RenderRequest, RenderStart } from "./render.ts";

const FIRST_VERSION = "4.0.552";
const POLL_MS = 250;

/** Sequences can mount in several commits. An empty timeline waits longer for its first one. */
const SETTLED_READS = 3;
const EMPTY_READS = 12;
const PAGE_ROWS = 2_000;

/** An idle page without progress for this long after the video is finished will not produce layers. */
const STALLED_MS = 60_000;

const pageState = Schema.Union([
  Schema.Struct({ state: Schema.Literals(["loading", "failed"]) }),
  Schema.Struct({
    state: Schema.Literal("ready"),
    durationInFrames: Schema.Int,
    fps: Schema.Finite,
    count: Schema.Int,
    signature: Schema.String,
  }),
]);

const pageRows = Schema.Array(
  Schema.Tuple([
    Schema.String,
    Schema.String,
    Schema.Int,
    Schema.Int,
    Schema.NullOr(Schema.Int),
    // Numbers of the element and of the component use it was written in.
    Schema.NullOr(Schema.Int),
    Schema.NullOr(Schema.Int),
  ]),
);

type PageRow = (typeof pageRows.Type)[number];

const layerType = Schema.Literals(["audio", "video", "image", "title"]);

/** What to read for one preview, and the staged files to write. */
export interface LayerRequest {
  readonly render: RenderRequest;
  /** The published preview. Paths in the sources file start from its folder. */
  readonly out: string;
  readonly layers: string;
  readonly sources: string;
}

export interface DetectedLayers {
  readonly count: number;
  /** Whether the sources file was written. */
  readonly sources: boolean;
}

function browserArgs(profile: string) {
  return [
    "--headless",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    // The same project code already runs unsandboxed in the browser Remotion opens for the render.
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--mute-audio",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-component-update",
    "--disable-background-networking",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--password-store=basic",
    "--use-mock-keychain",
    // Timing needs no GPU. Software WebGL keeps 3D scenes from failing.
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "about:blank",
  ];
}

const toLayer = ([name, source, from, durationInFrames, depth]: PageRow): CreativeLayer => {
  const type = Schema.is(layerType)(source) ? source : "sequence";
  const shown = layerName(name, type);

  return { name: shown, type, from, durationInFrames, ...(depth !== null && depth > 0 && { depth }) };
};

function toSource([, , , , , element, owner]: PageRow, { targets }: JsxSources) {
  const target = element === null ? undefined : targets[element];

  if (!target) return null;

  return [...target, ...((owner === null ? undefined : targets[owner]) ?? [])];
}

/** The first line of the sources file. Everything needed to render the same preview after an edit. */
function sourcesHeader({ render, out }: LayerRequest, { files }: JsxSources) {
  const root = relativePath(dirname(out), render.project.root);
  const entry = relativePath(render.project.root, render.entry);
  const props = render.props && relativePath(render.project.root, render.props);

  if (!files.length || !root || !entry || (render.props && !props)) return undefined;

  return { schemaVersion: 1, root, entry, ...(props && { props }), scale: render.scale, files };
}

/** Progress of one read. A page that is busy mounting a large timeline is never treated as stuck. */
class ReadProgress {
  #changed = performance.now();
  #waiting = false;

  change = () => {
    this.#changed = performance.now();
  };

  videoFinished = () => {
    this.change();
    this.#waiting = true;
  };

  check() {
    if (this.#waiting && performance.now() - this.#changed > STALLED_MS)
      throw new Error("The composition did not finish loading.");
  }
}

async function settledCount(browser: BrowserPipe, start: RenderStart, signal: AbortSignal, progress: ReadProgress) {
  let previous = "";
  let reads = 0;

  for (;;) {
    signal.throwIfAborted();
    const state = await browser.evaluate(pageState, "window.canopyLayers?.state() ?? { state: 'loading' }");

    if (state.state === "failed") throw new Error("The composition reported an error.");
    const current = state.state === "ready" ? state.signature : state.state;
    reads = current === previous ? reads + 1 : 1;

    if (current !== previous) progress.change();
    previous = current;

    if (state.state === "ready" && reads >= (state.count ? SETTLED_READS : EMPTY_READS)) {
      const { durationInFrames, fps } = start.composition;

      // Timings from another set of props would not match the video.
      if (state.durationInFrames !== durationInFrames || state.fps !== fps)
        throw new Error("The timeline does not match the rendered composition.");

      return state.count;
    }

    progress.check();
    await sleep(POLL_MS, undefined, { signal });
  }
}

/** Both files have one line per layer, in the same order. The sources start after their header. */
async function writeLayers(
  browser: BrowserPipe,
  count: number,
  request: LayerRequest,
  elements: JsxSources,
  signal: AbortSignal,
): Promise<DetectedLayers> {
  const header = sourcesHeader(request, elements);
  const layers = Bun.file(request.layers).writer();
  const sources = header && Bun.file(request.sources).writer();

  try {
    void sources?.write(`${JSON.stringify(header)}\n`);

    for (let row = 0; row < count; row += PAGE_ROWS) {
      signal.throwIfAborted();
      const rows = await browser.evaluate(pageRows, `window.canopyLayers.rows(${row}, ${row + PAGE_ROWS})`);

      for (const value of rows) {
        void layers.write(`${JSON.stringify(toLayer(value))}\n`);
        void sources?.write(`${JSON.stringify(toSource(value, elements))}\n`);
      }

      await Promise.all([layers.flush(), sources?.flush()]);
    }
  } finally {
    await Promise.all([layers.end(), sources?.end()]);
  }

  return { count, sources: header !== undefined };
}

async function readLayers(
  start: RenderStart,
  executable: string,
  request: LayerRequest,
  signal: AbortSignal,
  progress: ReadProgress,
) {
  const { project, runtime, temporary } = request.render;
  const elements = new JsxSources(project, runtime, temporary, signal);

  await using server = await serveBundle(start.bundle, progress.change, (script, code) =>
    elements.number(script, code),
  );

  const child = governNodeSpawn("harness", () =>
    spawn(executable, browserArgs(join(temporary, "layers-profile")), {
      env: { ...process.env, TMPDIR: temporary, TEMP: temporary, TMP: temporary },
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    }),
  );

  const closed = exited(child).catch(() => undefined);
  const stop = () => child.pid !== undefined && void terminateProcessTree(child.pid);
  signal.addEventListener("abort", stop, { once: true });

  try {
    const browser = new BrowserPipe(child);

    const config = {
      origin: new URL(server.url).origin,
      composition: start.composition.id,
      environment: start.environment,
      props: start.props,
    };

    await browser.open(server.url, `(${page.trim()})(${JSON.stringify(config)}, ${observer.trim()}, ${trace.trim()})`);
    const count = await settledCount(browser, start, signal, progress);
    const detected = await writeLayers(browser, count, request, elements, signal);

    if (!server.listsEveryScene())
      console.error("Some nested layers may be missing. This Remotion bundle has an unknown timeline.");

    return detected;
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await closed;
  }
}

/**
 * Reads the sequences and text of the whole composition from the bundle Remotion renders, into one JSON layer per
 * line, and the place of each in the project's files.
 * Resolves to undefined when this project or Remotion version does not expose them.
 */
export async function detectLayers(
  start: RenderStart,
  request: LayerRequest,
  videoFinished: Promise<unknown>,
  signal: AbortSignal,
): Promise<DetectedLayers | undefined> {
  if (!start.browser || Bun.semver.order(start.version, FIRST_VERSION) < 0) return undefined;

  const failed = new AbortController();
  const progress = new ReadProgress();
  void videoFinished.then(progress.videoFinished, () => failed.abort());

  try {
    const either = AbortSignal.any([signal, failed.signal]);

    return await readLayers(start, start.browser, request, either, progress);
  } catch {
    signal.throwIfAborted();

    return undefined;
  }
}
