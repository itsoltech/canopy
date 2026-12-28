import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isCreativePath, type CreativePreview } from "@canopy/domain/creative-preview";
import { Schema } from "effect";
import { detectLayers } from "./layers.ts";
import { findRemotionProject, scriptRuntime } from "./project.ts";
import { currentPreview, isRevisionPath, publishPreview } from "./publish.ts";
import { renderVideo, type RenderRequest, type RenderStart } from "./render.ts";
import { mixPeaks } from "./waveform.ts";

const DEFAULT_SCALE = 0.5;

const HELP = `Render a Remotion composition as a Creative preview for Canopy.

Usage: creative-preview --entry src/index.ts --composition Main --out ./previews/main.creative.json [options]

  --entry PATH         Remotion entry file. The project's own Remotion packages and config are used.
  --composition ID     Composition to render.
  --out PATH           Preview file ending in .creative.json. Running again adds a version next to it.
  --caption TEXT       What changed in this version.
  --from N --to N      Render frames N up to, not including, N. Use a range for quick checks of long videos.
  --props PATH         JSON file with input props.
  --scale N            Output scale. Use more than 1 for small compositions. Default: ${DEFAULT_SCALE}.
  --browser PATH       Use an installed Chrome instead of the browser Remotion downloads.
`;

class UsageError extends Error {}

const jsonObject = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

function frame(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);

  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed)) throw new UsageError(`${name} must be a frame number.`);

  return parsed;
}

function readOptions(args: readonly string[]) {
  let values;

  try {
    ({ values } = parseArgs({
      args: [...args],
      strict: true,
      options: {
        entry: { type: "string" },
        composition: { type: "string" },
        out: { type: "string" },
        caption: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        props: { type: "string" },
        scale: { type: "string" },
        browser: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (cause) {
    throw new UsageError(cause instanceof Error ? cause.message : "Unknown option.");
  }

  if (values.help) return undefined;
  const { entry, composition, out, props, browser } = values;

  if (!entry || !composition || !out) throw new UsageError("--entry, --composition and --out are required.");

  if (composition.startsWith("-")) throw new UsageError("--composition must be a composition ID.");

  if (!isCreativePath(out)) throw new UsageError("--out must end in .creative.json.");

  if (isRevisionPath(out)) throw new UsageError("--out is a saved version. Use the preview's own file name.");
  const from = frame(values.from, "--from");
  const to = frame(values.to, "--to");

  if (to !== undefined && to <= (from ?? 0)) throw new UsageError("--to must be greater than --from.");
  const scale = Number(values.scale ?? DEFAULT_SCALE);

  // Remotion checks the largest scale its renderer supports.
  if (!Number.isFinite(scale) || scale <= 0) throw new UsageError("--scale must be a number above 0.");
  const caption = values.caption?.trim();

  return {
    entry: resolve(entry),
    composition,
    out: resolve(out),
    scale,
    ...(caption && { caption }),
    ...((from !== undefined || to !== undefined) && { range: { from: from ?? 0, ...(to !== undefined && { to }) } }),
    ...(props && { props: resolve(props) }),
    ...(browser && { browser: Bun.which(browser) ?? resolve(browser) }),
  };
}

type Options = NonNullable<ReturnType<typeof readOptions>>;

async function checkInputs({ entry, props, browser }: Options) {
  for (const [name, path] of Object.entries({ "--entry": entry, "--props": props, "--browser": browser })) {
    if (path && !(await stat(path).catch(() => undefined))?.isFile()) throw new Error(`${name} was not found.`);
  }

  if (!props) return;

  try {
    Schema.decodeUnknownSync(jsonObject)(await Bun.file(props).text());
  } catch {
    throw new Error("--props must be a file with a JSON object.");
  }
}

/** One bundle serves both the render and the layer reader, which run side by side. */
async function renderWithLayers(request: RenderRequest, layersFile: string, signal: AbortSignal) {
  const rendered = Promise.withResolvers<RenderStart>();
  let layers: Promise<number | undefined> = Promise.resolve(undefined);
  let shown = 0;
  rendered.promise.catch(() => {});

  const onStart = (start: RenderStart) => {
    console.error(`Rendering ${start.composition.id}, ${start.to - start.from} frames.`);
    layers = detectLayers(start, layersFile, request.temporary, rendered.promise, signal);
    // The render may still be running when an interrupt ends the reader first.
    layers.catch(() => {});
  };

  const onProgress = (percent: number) => {
    if (percent < shown + 10) return;
    shown = percent;
    console.error(`Rendered ${percent}%.`);
  };

  renderVideo(request, signal, onStart, onProgress).then(rendered.resolve, rendered.reject);

  try {
    return { start: await rendered.promise, layerCount: await layers };
  } finally {
    // Its browser uses the temporary folder, which the caller deletes next.
    await layers.catch(() => undefined);
  }
}

async function createPreview(options: Options, signal: AbortSignal): Promise<CreativePreview> {
  await checkInputs(options);
  const project = await findRemotionProject(options.entry);
  currentPreview(options.out);
  await mkdir(dirname(options.out), { recursive: true });
  const staging = await mkdtemp(join(dirname(options.out), ".creative-preview-"));
  // Remotion compares real paths. The system folder is a link on macOS.
  const temporary = await realpath(await mkdtemp(join(tmpdir(), "canopy-creative-")));

  const remove = () =>
    Promise.all([staging, temporary].map((path) => rm(path, { recursive: true, force: true, maxRetries: 5 })));

  try {
    const { caption, range, props, browser } = options;
    const video = join(staging, "video.mp4");
    const layersFile = join(staging, "layers.jsonl");

    const request: RenderRequest = {
      project,
      runtime: scriptRuntime(),
      entry: options.entry,
      composition: options.composition,
      video,
      temporary,
      scale: options.scale,
      ...(range && { range }),
      ...(props && { props }),
      ...(browser && { browser }),
    };

    const { start, layerCount } = await renderWithLayers(request, layersFile, signal);
    const peaks = await mixPeaks(video, signal);
    signal.throwIfAborted();
    const { id, ...metadata } = start.composition;

    if (layerCount === undefined) console.error("Layers are unavailable for this composition.");

    return publishPreview(
      options.out,
      { folder: staging, video, ...(layerCount !== undefined && { layers: layersFile }) },
      {
        composition: id,
        ...metadata,
        from: start.from,
        to: start.to,
        layers: layerCount === undefined ? "unavailable" : "detected",
        ...(peaks?.length && { peaks }),
        ...(caption && { caption }),
      },
    );
  } finally {
    await remove();
  }
}

/** Runs in the agent's shell, with its permissions. Returns the exit code. */
export async function runCreativePreview(args: readonly string[]): Promise<number> {
  const interrupted = new AbortController();
  const interrupt = () => interrupted.abort();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

  for (const name of signals) process.on(name, interrupt);

  try {
    const options = readOptions(args);

    if (!options) {
      console.info(HELP);

      return 0;
    }

    const preview = await createPreview(options, interrupted.signal);
    const path = relative(process.cwd(), options.out) || basename(options.out);
    console.info(
      `Creative preview ready: ${path}\nComposition ${preview.composition}, frames ${preview.from}-${preview.to - 1} of ${preview.durationInFrames}, revision ${preview.revision}.`,
    );

    return 0;
  } catch (cause) {
    if (interrupted.signal.aborted) {
      console.error("Cancelled. The previous preview is unchanged.");

      return 130;
    }

    console.error(cause instanceof Error ? cause.message : "The Creative preview could not be created.");

    if (!(cause instanceof UsageError)) return 1;
    console.error("Run creative-preview --help for the options.");

    return 64;
  } finally {
    for (const name of signals) process.off(name, interrupt);
  }
}
