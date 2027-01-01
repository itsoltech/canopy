import { Aggregate, mergeCoverage } from "@canopy/domain/diagnostics";
import type { Slot, BucketBudget } from "./buckets.ts";
import type { RpcCollector } from "./collector.ts";

const HISTOGRAMS = ["duration", "firstMessage", "requestBytes", "responseBytes"] as const;

/** Closed minutes enter/leave each rolling sum once. Current-minute mutations stay separate. */
class RollingWindow {
  limited = false;
  #bytes = 0;
  values = new Map<number, Aggregate>();
  slots = new Set<Slot>();
  revision = -1;
  minute = -1;
  closedTick = -1;
  coverage: Slot["coverage"] = [];

  constructor(readonly budget: BucketBudget) {}

  #reserve(bytes: number) {
    // Leave room for non-RPC snapshot data. On cache pressure the reader merges the original slots.
    if (this.budget.available < bytes + 128 * 1024 || !this.budget.reserve(bytes)) {
      this.limited = true;

      return false;
    }

    this.#bytes += bytes;

    return true;
  }

  #release(bytes: number) {
    this.#bytes -= bytes;
    this.budget.used -= bytes;
  }

  #clear() {
    this.budget.used -= this.#bytes;
    this.#bytes = 0;
    this.values.clear();
  }

  update(collector: RpcCollector, start: number, end: number) {
    if (this.minute === end && this.revision === collector.historyRevision && this.closedTick === collector.closedTick)
      return this;
    const next = new Set([...collector.minutes.between(start, end), ...collector.historyMinutes.between(start, end)]);

    // Rebuild after restore/expiry or saturation, where subtracting a clipped count is ambiguous.
    if (
      this.limited ||
      this.revision !== collector.historyRevision ||
      [...this.values.values()].some((value) => value.limited)
    ) {
      this.#clear();
      this.slots.clear();
    }

    this.limited = false;

    for (const slot of this.slots)
      if (!next.has(slot))
        for (const [id, value] of slot.series) {
          const aggregate = this.values.get(id);

          if (!aggregate) continue;
          const before = aggregate.bytes;
          aggregate.subtract(value);
          this.#release(before - aggregate.bytes);
        }

    for (const slot of next)
      if (!this.slots.has(slot))
        for (const [id, value] of slot.series) {
          let aggregate = this.values.get(id);

          if (!aggregate) {
            if (!this.#reserve(Aggregate.baseBytes)) continue;
            aggregate = new Aggregate(true, (bytes) => this.#reserve(bytes));
            this.values.set(id, aggregate);
          }

          aggregate.merge(value);
        }

    // Extrema are not additive. Refresh them from bounded sparse minutes at rollover only.
    for (const aggregate of this.values.values()) {
      aggregate.maxInFlight = 0;

      for (const name of HISTOGRAMS) {
        const histogram = aggregate[name];

        if (!histogram) continue;
        histogram.max = 0;
        histogram.min = Infinity;
      }
    }

    const present = new Set<number>();

    for (const slot of next)
      for (const [id, value] of slot.series) {
        present.add(id);
        const aggregate = this.values.get(id);

        if (!aggregate) continue;
        aggregate.maxInFlight = Math.max(aggregate.maxInFlight, value.maxInFlight);

        for (const name of HISTOGRAMS) {
          const target = aggregate[name];
          const source = value[name];

          if (!target || !source) continue;
          target.max = Math.max(target.max, source.max);
          target.min = Math.min(target.min, source.min);
        }
      }

    for (const [id, value] of this.values) {
      if (present.has(id)) continue;
      this.#release(value.bytes);
      this.values.delete(id);
    }

    this.coverage = mergeCoverage([...next].flatMap((slot) => slot.coverage));
    this.slots = next;
    this.minute = end;
    this.revision = collector.historyRevision;
    this.closedTick = collector.closedTick;

    if (this.limited) this.#clear();

    return this;
  }
}

const windows = new WeakMap<RpcCollector, Map<number, RollingWindow>>();

export function resetWindows(collector: RpcCollector) {
  windows.delete(collector);
  collector.windowBudget.used = 0;
}

export function closedWindow(collector: RpcCollector, minutes: number, start: number, end: number) {
  let views = windows.get(collector);

  if (!views) {
    views = new Map();
    windows.set(collector, views);
  }

  let view = views.get(minutes);

  if (!view) {
    view = new RollingWindow(collector.windowBudget);
    views.set(minutes, view);
  }

  return view.update(collector, start, end);
}

export function updateWindows(collector: RpcCollector) {
  const now = collector.clock.utc();
  const end = Math.floor(now / 60_000) * 60_000;
  closedWindow(collector, 15, end - 14 * 60_000, end);
  closedWindow(collector, 60, end - 59 * 60_000, end);
  closedWindow(collector, 1440, Math.floor(now / 3_600_000) * 3_600_000, end);
}
