import { Option, Schema } from "effect";
import { validExactThreadFilePath } from "./thread-files.ts";

const frame = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const positive = Schema.Int.check(Schema.isGreaterThan(0));
const revision = Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/));
const label = Schema.String.check(Schema.isPattern(/\S/));

// Keep the index independent of the number of layers and revisions. Each older
// render has its own immutable index, next to its video and layer stream.
const preview = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  composition: label,
  revision,
  previous: Schema.optionalKey(revision),
  fps: Schema.Finite.check(Schema.isGreaterThan(0)),
  width: positive,
  height: positive,
  durationInFrames: positive,
  from: frame,
  to: positive,
  layers: Schema.Literals(["detected", "unavailable"]),
  peaks: Schema.optionalKey(Schema.Array(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })))),
  caption: Schema.optionalKey(Schema.String),
});

const layer = Schema.Struct({
  name: label,
  type: Schema.Literals(["sequence", "video", "image", "audio", "title"]),
  from: frame,
  durationInFrames: positive,
  depth: Schema.optionalKey(frame),
});

export type CreativePreview = typeof preview.Type;

export type CreativeLayer = typeof layer.Type;

/** Global composition frames. The end of the range is exclusive. */
export interface CreativeSelection {
  readonly from: number;
  readonly to: number;
  readonly layer?: CreativeLayer;
}

const decodePreview = Schema.decodeUnknownOption(Schema.fromJsonString(preview), { onExcessProperty: "error" });
const decodeLayer = Schema.decodeUnknownOption(Schema.fromJsonString(layer), { onExcessProperty: "error" });

export function parseCreativePreview(text: string): CreativePreview {
  const value = Option.getOrUndefined(decodePreview(text));

  if (
    !value ||
    value.previous === value.revision ||
    value.to > value.durationInFrames ||
    value.from >= value.to ||
    !Number.isFinite(value.durationInFrames / value.fps)
  )
    throw new Error("This Creative preview is invalid. Generate it again.");

  return value;
}

export function parseCreativeLayer(text: string): CreativeLayer {
  const value = Option.getOrUndefined(decodeLayer(text));

  if (!value || !Number.isSafeInteger(value.from + value.durationInFrames))
    throw new Error("Canopy could not read a layer. Generate the preview again.");

  return value;
}

export const isCreativePath = (path: string) => /\.creative\.json$/i.test(path);

const extensions = { video: "mp4", layers: "layers.jsonl", manifest: "creative.json" };

// A manifest may identify its render, never supply a URL or choose a path.
export function creativeResourcePath(path: string, id: string, kind: keyof typeof extensions): string {
  if (!validExactThreadFilePath(path) || !isCreativePath(path) || !Schema.is(revision)(id))
    throw new Error("Open a Creative preview in this workspace.");

  const resource = path.slice(0, path.lastIndexOf("/") + 1) + `creative-${id}.${extensions[kind]}`;

  if (!validExactThreadFilePath(resource)) throw new Error("Move the preview to a folder with a shorter path.");

  return resource;
}
