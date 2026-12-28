import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { creativeResourcePath, type CreativePreview, type CreativeSelection } from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import type { TimelineView } from "@canopy/domain/timeline-view";
import type { Position } from "./usePreview";

const numbers = new Intl.NumberFormat("en");

export function frameLabel(frame: number, range?: CreativeSelection) {
  if (range && range.to - range.from > 1) return `Frames ${numbers.format(range.from)}–${numbers.format(range.to - 1)}`;

  return `Frame ${numbers.format(range?.from ?? frame)}`;
}

export function previewCitation(threadId: string, path: string, preview: CreativePreview, at: Position) {
  const layer = at.selection?.layer;

  const text = [
    `${frameLabel(at.frame, at.selection)} · ${preview.fps} fps`,
    `Revision ${preview.revision}`,
    `Composition ${JSON.stringify(preview.composition)}`,
    `Preview ${JSON.stringify(path)} (zero-based frames, inclusive)`,
    ...(layer ? [`Layer ${JSON.stringify(layer.name)} (${layer.type})`] : []),
  ].join("\n");

  return create(ui.QuoteSchema, {
    sourceKind: "file",
    sourceThreadId: threadId,
    sourceAuthor: creativeResourcePath(path, preview.revision, "manifest"),
    text,
  });
}

/** Only generated workspace snapshots can open the timeline from a saved citation. */
export function creativeSource(quote: ui.Quote): TimelineView | undefined {
  const path = quote.sourceAuthor;

  if (quote.sourceKind !== "file" || !quote.sourceThreadId || !validExactThreadFilePath(path)) return;
  const revision = /\/creative-([a-f0-9]{32})\.creative\.json$/.exec(path)?.[1];

  if (!revision) return;

  // A passage can be edited. Only use the label as a seek hint, never as a path or revision.
  const range = /^Frames? ([\d,]+)(?:–([\d,]+))? · /.exec(quote.text);
  const frame = Number(range?.[1]?.replaceAll(",", ""));

  if (!Number.isSafeInteger(frame) || frame < 0) return { path, revision };
  const last = Number(range?.[2]?.replaceAll(",", ""));

  if (Number.isSafeInteger(last + 1) && last >= frame) return { path, revision, frame, end: last + 1 };

  return { path, revision, frame };
}
