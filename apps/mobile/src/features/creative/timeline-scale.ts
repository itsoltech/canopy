import type { CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";
import { videoClock } from "@canopy/ui/video-controls";

export type Span = Pick<CreativeSelection, "from" | "to">;

const numbers = new Intl.NumberFormat("en");

export function range(a: number, b: number): Span {
  "worklet";

  return { from: Math.min(a, b), to: Math.max(a, b) + 1 };
}

export function frameAt(view: Span, x: number, width: number) {
  "worklet";
  const offset = Math.floor((x / width) * (view.to - view.from));

  return Math.min(view.to - 1, view.from + Math.max(0, offset));
}

/** Project only the visible intersection. No native view needs to span the composition. */
export function segment(view: Span, width: number, from: number, to: number) {
  "worklet";
  const start = Math.max(view.from, from);
  const end = Math.min(view.to, to);
  const unit = width / (view.to - view.from);
  const size = end > start ? Math.min(width, Math.max(2, (end - start) * unit)) : 0;

  return { left: size ? Math.min(width - size, (start - view.from) * unit) : 0, width: size };
}

export function viewport(preview: Span, start: number, length: number): Span {
  const size = Math.max(1, Math.min(preview.to - preview.from, Math.floor(length)));
  const from = Math.max(preview.from, Math.min(preview.to - size, Math.round(start)));

  return { from, to: from + size };
}

export function reveal(preview: Span, view: Span, frame: number) {
  if (frame >= view.from && frame < view.to) return view;
  const length = view.to - view.from;

  return viewport(preview, frame - Math.floor(length / 4), length);
}

/** Keep the same frame under the playhead, or zoom into the center after manual paging. */
export function zoom(preview: Span, view: Span, frame: number, factor: number) {
  const length = view.to - view.from;
  const size = Math.max(1, Math.floor(length * factor));
  const offset = frame >= view.from && frame < view.to ? frame - view.from : Math.floor(length / 2);

  return viewport(preview, view.from + offset - Math.floor((offset / length) * size), size);
}

export function ticks(view: Span, fps: number, width: number, fontSize: number) {
  const length = view.to - view.from;
  const seconds = fps >= 1 && length / fps >= Math.max(1, Math.floor(width / (fontSize * 6)));
  const frameLabel = (frame: number) => `F${numbers.format(frame)}`;
  const label = seconds ? videoClock : frameLabel;
  const unit = seconds ? fps : 1;
  const spacing = Math.max(6, label(Math.ceil(view.to / unit)).length * 0.75 + 1) * fontSize;
  const count = Math.max(1, Math.min(length, Math.floor(width / spacing)));
  const step = Math.max(1, Math.floor(length / unit / count));
  // Align to composition time even when a partial render starts between seconds.
  const start = Math.ceil(view.from / unit);
  const marks = [];

  for (let i = 0; i < count; i++) {
    const value = start + i * step;
    const offset = Math.max(0, Math.round(value * unit) - view.from);
    const left = width * (offset / length);

    if (left > width - spacing * 0.6) break;
    marks.push({ left, text: label(value) });
  }

  return marks.length ? marks : [{ left: 0, text: frameLabel(view.from) }];
}

/** Fold the visible peaks into one SVG path, retaining transients even when zoomed out. */
export function waveform(preview: CreativePreview, view: Span, width: number) {
  const peaks = preview.peaks;

  if (!peaks?.length) return "";
  const density = peaks.length / (preview.to - preview.from);
  const first = (view.from - preview.from) * density;
  const bars = Math.max(1, Math.floor(width / 3));
  const step = ((view.to - view.from) * density) / bars;
  let path = "";

  for (let i = 0; i < bars; i++) {
    const end = Math.min(peaks.length, Math.ceil(first + (i + 1) * step));
    let peak = 0;

    for (let p = Math.floor(first + i * step); p < end; p++) peak = Math.max(peak, peaks[p] ?? 0);
    const height = Math.max(1, Math.round(Math.sqrt(peak) * 15));
    path += `M${Math.round(((i + 0.5) * width) / bars)} ${16 - height}v${height * 2}`;
  }

  return path;
}
