import type { ResearchTrial } from "@canopy/domain/autoresearch";

export interface MetricPoint {
  trial: ResearchTrial;
  index: number;
  value: number | undefined;
  breakBefore: boolean;
}

interface MetricRange {
  from?: number | undefined;
  to?: number | undefined;
  selected?: number | undefined;
  limit?: number;
}

// A metric can have the same name as an inherited object property.
export function metricValue(trial: ResearchTrial, name: string) {
  if (trial.pruned) return undefined;
  const value = trial.metrics[name];

  return Number.isFinite(value) ? value : undefined;
}

// Trials arrive sorted by round. Zooming into a narrow range only scans that range.
function lowerBound(trials: readonly ResearchTrial[], id: number) {
  let start = 0;
  let end = trials.length;

  while (start < end) {
    const middle = Math.floor((start + end) / 2);

    if (trials[middle]!.index < id) start = middle + 1;
    else end = middle;
  }

  return start;
}

function sample(
  trials: readonly ResearchTrial[],
  metric: string,
  start: number,
  end: number,
  limit: number,
  selected: number | undefined,
) {
  const keep = new Set<number>();

  if (selected !== undefined) {
    const position = lowerBound(trials, selected);

    if (position >= start && position < end && trials[position]!.index === selected) keep.add(position);
  }

  // Reserve two places for extrema before taking the endpoints. With five or
  // more places we can always retain both endpoints and the exact selection.
  if (limit - keep.size > 2) keep.add(start);

  if (limit - keep.size > 2) keep.add(end - 1);
  const buckets = Math.max(1, Math.floor((limit - keep.size) / 2));
  const width = (end - start) / buckets;

  for (let b = 0; b < buckets; b++) {
    const first = start + Math.floor(b * width);
    const after = b === buckets - 1 ? end : start + Math.floor((b + 1) * width);
    let min: number | undefined;
    let max: number | undefined;

    for (let i = first; i < after; i++) {
      const value = metricValue(trials[i]!, metric);

      if (value === undefined) continue;

      if (min === undefined || value < trials[min]!.metrics[metric]!) min = i;

      if (max === undefined || value >= trials[max]!.metrics[metric]!) max = i;
    }

    if (keep.size < limit) keep.add(min ?? first);

    if (max !== undefined && keep.size < limit) keep.add(max);
  }

  return keep;
}

/** Inclusive round range. The extrema and gaps refer to the full visible range. */
export function metricSeries(trials: readonly ResearchTrial[], metric: string, range: MetricRange = {}) {
  const start = range.from === undefined ? 0 : lowerBound(trials, range.from);
  const end = range.to === undefined ? trials.length : lowerBound(trials, range.to + 1);
  const count = Math.max(0, end - start);
  const limit = Math.max(1, Math.trunc(range.limit ?? 120));
  const keep = count > limit ? sample(trials, metric, start, end, limit, range.selected) : undefined;
  const points: MetricPoint[] = [];
  let low: number | undefined;
  let high: number | undefined;
  let gap = true;

  // Read even the discarded rounds so a missing metric or a skipped round
  // never becomes a continuous line between two otherwise valid samples.
  for (let i = start; i < end; i++) {
    const trial = trials[i]!;
    const value = metricValue(trial, metric);

    if (value === undefined || (i > start && trial.index !== trials[i - 1]!.index + 1)) gap = true;

    if (value !== undefined) {
      if (low === undefined || value < low) low = value;

      if (high === undefined || value > high) high = value;
    }

    if (keep && !keep.has(i)) continue;
    points.push({ trial, index: trial.index, value, breakBefore: gap });
    gap = value === undefined;
  }

  return { points, count, low, high };
}
