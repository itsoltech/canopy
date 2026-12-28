import type { CreativeLayer, CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";

type Span = Pick<CreativeSelection, "from" | "to">;

const numbers = new Intl.NumberFormat("en");

/** Frame labels include the last visible frame. The wire format excludes the end. */
export function frameLabel({ from, to }: Span) {
  return to === from + 1 ? `Frame ${numbers.format(from)}` : `Frames ${numbers.format(from)}–${numbers.format(to - 1)}`;
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

/** The viewport lives in frames. Neither zoom nor a long composition changes the DOM width. */
export function viewport(preview: Span, start: number, length: number): Span {
  const size = clamp(Math.round(length), 1, preview.to - preview.from);
  const from = clamp(Math.round(start), preview.from, preview.to - size);

  return { from, to: from + size };
}

export function position(view: Span, frame: number) {
  return (frame - view.from) / (view.to - view.from);
}

export function frameAt(view: Span, fraction: number) {
  return view.from + clamp(Math.floor(fraction * (view.to - view.from)), 0, view.to - view.from - 1);
}

export function range(anchor: number, cursor: number): CreativeSelection {
  return { from: Math.min(anchor, cursor), to: Math.max(anchor, cursor) + 1 };
}

export function selectLayer(preview: Span, layer: CreativeLayer): CreativeSelection | undefined {
  const from = Math.max(layer.from, preview.from);
  const to = Math.min(layer.from + layer.durationInFrames, preview.to);

  if (from < to) return { from, to, layer };
}

/** Clip before computing CSS percentages, including for layers spanning both edges. */
export function segment(view: Span, span: Span | undefined) {
  if (!span || span.to <= view.from || span.from >= view.to) return;
  const left = Math.max(0, position(view, span.from));
  const right = Math.min(1, position(view, span.to));

  return { left: left * 100, width: (right - left) * 100 };
}

const clockPart = new Intl.NumberFormat("en", { minimumIntegerDigits: 2, useGrouping: false });

function clock(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const prefix = hours ? `${hours}:${clockPart.format(minutes % 60)}` : String(minutes);

  return `${prefix}:${clockPart.format(seconds % 60)}`;
}

function niceStep(minimum: number) {
  const power = 10 ** Math.floor(Math.log10(Math.max(1, minimum)));
  const units = minimum / power;

  if (units <= 1) return power;

  if (units <= 2) return power * 2;

  if (units <= 5) return power * 5;

  return power * 10;
}

/** Whole seconds on the overview, exact global frames when zoomed into a cut. */
export function ruler(view: Span, fps: number, width: number, spacing: number) {
  const length = view.to - view.from;
  const seconds = fps >= 1 && length >= fps * Math.max(1, Math.floor(width / spacing));
  const unit = seconds ? fps : 1;
  const label = (n: number) => (seconds ? clock(n) : `F${n.toLocaleString("en")}`);
  // Reserve the actual number of digits at high global frame numbers.
  const labelWidth = Math.max(spacing, ((label(Math.ceil(view.to / unit)).length + 2) * spacing) / 12);
  const count = Math.max(1, Math.floor(width / labelWidth));
  const step = niceStep(length / unit / count);
  const start = Math.ceil(view.from / unit / step) * step;
  const ticks = [];

  for (let i = 0; i < count; i++) {
    const n = start + i * step;
    const at = position(view, Math.round(n * unit));

    if (at >= 1) break;

    if (at >= 0 && width * (1 - at) >= labelWidth / 2) ticks.push({ at, text: label(n) });
  }

  if (!ticks.length) ticks.push({ at: 0, text: `F${view.from.toLocaleString("en")}` });

  return ticks;
}

/** One path for the visible mix. Preserve short transients when several peaks share a column. */
export function waveform(preview: CreativePreview, view: Span, width: number) {
  const peaks = preview.peaks;

  if (!peaks?.length || !width) return "";
  const first = position(preview, view.from) * peaks.length;
  const count = ((view.to - view.from) / (preview.to - preview.from)) * peaks.length;
  const columns = Math.ceil(width / 3);
  let path = "";

  for (let x = 0; x < columns; x++) {
    const start = Math.floor(first + (x * count) / columns);
    const end = Math.min(peaks.length, Math.ceil(first + ((x + 1) * count) / columns));
    let peak = 0;

    for (let i = start; i < end; i++) peak = Math.max(peak, peaks[i] ?? 0);
    // Square-root scaling leaves quiet passages legible without clipping louder transients.
    const height = Math.max(1, Math.round(Math.sqrt(peak) * 15));
    path += `M${x * 3 + 1} ${16 - height}v${height * 2}`;
  }

  return path;
}
