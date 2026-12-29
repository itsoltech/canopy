import { Option, Schema } from "effect";
import { isNumber, isString, parseObject } from "./json.ts";
import { validExactThreadFilePath } from "./thread-files.ts";

export { CreativeLayerTree } from "./creative-layer-tree.ts";

export * from "./creative-edit.ts";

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

export type CreativePreview = typeof preview.Type;

export interface CreativeLayer {
  readonly name: string;
  readonly type: "sequence" | "video" | "image" | "audio" | "title";
  readonly from: number;
  readonly durationInFrames: number;
  readonly depth?: number;
}

/** Global composition frames. The end of the range is exclusive. */
export interface CreativeSelection {
  readonly from: number;
  readonly to: number;
  readonly layer?: CreativeLayer;
}

const decodePreview = Schema.decodeUnknownOption(Schema.fromJsonString(preview), { onExcessProperty: "error" });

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

// JSONL is the hot path on Hermes. Decode a row without constructing an Effect per record.
export function parseCreativeLayer(text: string): CreativeLayer {
  const row = parseObject(text);
  const { name, type, from, durationInFrames, depth } = row;

  if (
    !isString(name) ||
    !/\S/.test(name) ||
    (type !== "sequence" && type !== "video" && type !== "image" && type !== "audio" && type !== "title") ||
    !isNumber(from) ||
    !Number.isSafeInteger(from) ||
    from < 0 ||
    !isNumber(durationInFrames) ||
    !Number.isSafeInteger(durationInFrames) ||
    durationInFrames <= 0 ||
    !Number.isSafeInteger(from + durationInFrames) ||
    (depth !== undefined && (!isNumber(depth) || !Number.isSafeInteger(depth) || depth < 0)) ||
    Object.keys(row).length !== (depth === undefined ? 4 : 5)
  )
    throw new Error("Canopy could not read a layer. Generate the preview again.");

  return depth === undefined ? { name, type, from, durationInFrames } : { name, type, from, durationInFrames, depth };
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
