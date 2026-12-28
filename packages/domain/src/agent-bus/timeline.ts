import type { Item } from "@canopy/contracts";
import { Option, Schema } from "effect";
import { isCreativePath } from "../creative-preview.ts";
import { validExactThreadFilePath } from "../thread-files.ts";
import { previewArgumentsOf } from "./preview.ts";

const frame = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const timelineView = Schema.Struct({
  path: Schema.String.annotate({
    description: "Exact workspace path to the manifest, e.g. ./out/main.creative.json. Use literal spaces.",
  }).check(
    Schema.makeFilter((path) => validExactThreadFilePath(path) && isCreativePath(path), {
      message: "Use an exact ./ path to a .creative.json manifest in this thread's workspace.",
    }),
  ),
  frame: Schema.optionalKey(frame.annotate({ description: "Zero-based frame in the full composition." })),
  end: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
      description: "Exclusive end of the range. Include frame and set end greater than frame.",
    }),
  ),
  revision: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u)).annotate({
      description: "Revision ID from the manifest. Omit to use the current version.",
    }),
  ),
}).check(
  Schema.makeFilter(({ frame, end }) => end === undefined || (frame !== undefined && end > frame), {
    message: "To select a range, provide frame and an exclusive end greater than frame.",
  }),
);

export type TimelineView = typeof timelineView.Type;

export const showTimeline = {
  name: "show_timeline",
  description:
    "Request a Creative preview in this thread. First generate the manifest with creative-preview in the shell. " +
    "Pass frame to seek or frame and end to select a range. Use global composition frames even for a partial render. " +
    "updated:true only confirms the request was recorded. This tool cannot verify the files or playback.",
  args: timelineView,
  mutates: true,
} as const;

const decodeView = Schema.decodeUnknownOption(Schema.fromJsonString(timelineView), { onExcessProperty: "error" });

export function timelineViewOf(item: Item): TimelineView | undefined {
  const args = previewArgumentsOf(item, showTimeline.name);

  return args === undefined ? undefined : Option.getOrUndefined(decodeView(args));
}
