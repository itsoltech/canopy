import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { DiagnosticsLosses, type LimitReason } from "./losses.ts";
import { DatabaseBlock, databaseSeries } from "./database-block.ts";
import {
  Aggregate,
  Measure,
  measureKey,
  metricOf,
  rpcOf,
  METRIC_DEFINITIONS,
  mergeCoverage,
} from "@canopy/domain/diagnostics";

export type Slot = {
  at: number;
  coverage: ui.DiagnosticsCoverage[];
  series: Map<number, Aggregate>;
  measures?: Map<number, Measure>;
  database?: DatabaseBlock;
  hasTimings?: boolean;
  correlations?: number;
  droppedSamples?: bigint;
  limitReasons?: string[];
};

/** Allocations, including conservative object/Map overhead, share one process budget. */
export class BucketBudget {
  used = 0;
  protectedUsed = 0;
  dropped = 0;
  clock = Date.now;
  #losses: DiagnosticsLosses | undefined;
  constructor(
    readonly limit = 6 * 1024 * 1024,
    readonly parent?: BucketBudget,
    readonly headroom = 0,
  ) {
    this.clock = parent?.clock ?? Date.now;
  }

  drop(reason: LimitReason = "memory", at = this.clock(), count = 1) {
    this.dropped += count;

    if (this.parent) this.parent.drop(reason, at, count);
    else {
      this.#losses ??= new DiagnosticsLosses();
      this.#losses.add(reason, at, count);
    }
  }

  release(bytes: number) {
    this.used -= bytes;
    this.parent?.release(bytes);
  }

  releaseProtected(bytes: number) {
    this.release(bytes);
    this.protectedUsed -= bytes;
  }

  losses(start: number, end: number) {
    return this.#losses?.between(start, end) ?? { count: 0, reasons: [] };
  }

  get available(): number {
    const free = this.limit - this.used - Math.max(0, this.headroom - this.protectedUsed);

    return this.parent ? Math.min(free, this.parent.available) : free;
  }

  reserve(bytes: number, priority = false) {
    const remaining = priority ? 0 : Math.max(0, this.headroom - this.protectedUsed);

    if (this.used + bytes > this.limit - remaining) {
      this.drop();

      return false;
    }

    if (this.parent && !this.parent.reserve(bytes)) return false;

    if (priority) this.protectedUsed += bytes;
    this.used += bytes;

    return true;
  }
}

const SLOT_BYTES = 2048;

export function coreMeasure(id: number, rpc: number) {
  const group = METRIC_DEFINITIONS.get(id)?.group;

  return !rpc && (group === "process" || group === "queues");
}

export class Buckets {
  readonly slots: (Slot | undefined)[];
  #last: Slot | undefined;
  readonly #reserveSeries = (bytes: number) => this.budget.reserve(bytes);
  readonly #reserveCore = (bytes: number) => this.budget.reserve(bytes, true);
  readonly #reserveMeasure = (bytes: number) => this.measureBudget.reserve(bytes);
  readonly #reserveDatabase = (bytes: number) => this.databaseBudget.reserve(bytes);
  constructor(
    readonly width: number,
    readonly count: number,
    readonly budget: BucketBudget,
    readonly measureBudget = budget,
    readonly databaseBudget = measureBudget,
    readonly protectCore = false,
  ) {
    this.slots = Array.from<Slot | undefined>({ length: count });
  }

  slot(now: number): Slot | undefined {
    const last = this.#last;

    if (last && now >= last.at && now < last.at + this.width) return last;
    const at = Math.floor(now / this.width) * this.width;
    const index = Math.floor(at / this.width) % this.count;
    let slot = this.slots[index];

    if (slot?.at !== at) {
      if (slot) {
        this.#release(slot);
        this.slots[index] = undefined;
      }

      if (!this.budget.reserve(SLOT_BYTES, this.protectCore)) return;
      slot = { at, series: new Map(), coverage: [] };
      this.slots[index] = slot;
    }

    this.#last = slot;

    return slot;
  }

  series(now: number, id: number) {
    const slot = this.slot(now);

    if (!slot) return;
    let series = slot.series.get(id);

    if (!series && this.budget.reserve(Aggregate.baseBytes)) {
      series = new Aggregate(true, this.#reserveSeries);
      slot.series.set(id, series);
    }

    return series;
  }

  measure(now: number, id: number, rpc = 0) {
    if (!METRIC_DEFINITIONS.has(id)) return;
    const slot = this.slot(now);

    if (!slot) return;

    return this.#measure(slot, now, id, rpc);
  }

  recordDatabase(id: number, elapsed: number, error: boolean, rpc: number, now: number, index: number) {
    const slot = this.slot(now);

    if (!slot) return;
    this.#measure(slot, now, id, 0)?.timing(elapsed, error, now, index);

    if (rpc) this.#measure(slot, now, id, rpc)?.timing(elapsed, error, now, index);

    if (id % 8 === 1) {
      this.#measure(slot, now, 11, 0)?.counter(1, false, now);

      if (id === 1001) this.#measure(slot, now, 10, 0)?.counter(1, false, now);
    }

    if (id % 8 === 0) this.#measure(slot, now, 12, 0)?.timing(elapsed, error, now, index);
  }

  #measure(slot: Slot, now: number, id: number, rpc: number) {
    const key = measureKey(id, rpc);
    let value = slot.measures?.get(key);

    if (!value) {
      // Correlations are optional detail. Global family/resource series keep their space.
      const newCorrelation = rpc && slot.database?.offset(key) === undefined;

      if (newCorrelation && (slot.correlations ?? 0) >= 256) {
        this.budget.drop("correlations", now);

        return;
      }

      const reserve =
        this.protectCore && coreMeasure(id, rpc)
          ? this.#reserveCore
          : databaseSeries(id)
            ? this.#reserveDatabase
            : this.#reserveMeasure;

      if (!reserve(256)) return;
      value = new Measure(reserve);
      slot.measures ??= new Map();
      slot.measures.set(key, value);

      if (databaseSeries(id)) slot.hasTimings = true;

      if (newCorrelation) slot.correlations = (slot.correlations ?? 0) + 1;
    }

    return value;
  }

  restoreMeasures(process: ui.DiagnosticsProcess, at: number) {
    for (const value of process.measures) this.measure(at, value.metricId, value.rpcMethodId)?.merge(value);
  }

  compactBefore(now: number) {
    for (const slot of this.slots) {
      if (!slot?.hasTimings || !slot.measures || slot.database || slot.at + this.width > now) continue;
      const result = DatabaseBlock.pack(slot.measures, this.databaseBudget.available);

      if (!result) continue;
      slot.database = result.block;
      this.databaseBudget.release(result.saved);
    }
  }

  cover(start: number, end: number) {
    for (let at = start; at < end;) {
      const stop = Math.min(end, (Math.floor(at / this.width) + 1) * this.width);
      const slot = this.slot(at);

      if (slot) {
        const last = slot.coverage.at(-1);

        if (last && last.endMs === BigInt(Math.floor(at))) last.endMs = BigInt(Math.floor(stop));
        else if (slot.coverage.length < 64)
          slot.coverage.push(
            create(ui.DiagnosticsCoverageSchema, {
              startMs: BigInt(Math.floor(at)),
              endMs: BigInt(Math.floor(stop)),
            }),
          );
        else this.budget.drop("coverage", at);
      }

      at = stop;
    }
  }

  restore(process: ui.DiagnosticsProcess, at: number) {
    const slot = this.slot(at);

    if (!slot) return;
    slot.coverage = mergeCoverage([...slot.coverage, ...process.coverage]);

    for (const value of process.series) this.series(at, value.methodId)?.merge(value);
    this.restoreMeasures(process, at);
  }

  restoreBytes(process: ui.DiagnosticsProcess, at: number) {
    const bucket = Math.floor(at / this.width) * this.width;
    const slot = this.slots.find((value) => value?.at === bucket);

    return (
      (slot ? 0 : SLOT_BYTES) +
      process.series.reduce((sum, value) => sum + Aggregate.restoreBytes(value, slot?.series.get(value.methodId)), 0) +
      this.restoreMeasureBytes(process, at)
    );
  }

  restoreMeasureBytes(process: ui.DiagnosticsProcess, at: number, databaseOnly = false) {
    const bucket = Math.floor(at / this.width) * this.width;
    const slot = this.slots.find((value) => value?.at === bucket);

    return process.measures.reduce((sum, value) => {
      if (databaseOnly && !databaseSeries(value.metricId)) return sum;
      const existing = slot?.measures?.get(measureKey(value.metricId, value.rpcMethodId));
      const indices = value.histogram?.indices ?? [];

      if (!existing) return sum + 400 + indices.length * 48;

      return (
        sum +
        (value.histogram && !existing.histogram ? 144 : 0) +
        indices.filter((index) => !existing.histogram?.indices.includes(index)).length * 48
      );
    }, 0);
  }

  evictOldest(before = Infinity) {
    const oldest = this.slots.reduce<Slot | undefined>(
      (previous, slot) => (slot && slot.at < before && (!previous || slot.at < previous.at) ? slot : previous),
      undefined,
    );

    if (!oldest) return false;
    this.slots[Math.floor(oldest.at / this.width) % this.count] = undefined;
    this.#release(oldest);

    return oldest;
  }

  #release(slot: Slot) {
    if (this.#last === slot) this.#last = undefined;

    if (this.protectCore) this.budget.releaseProtected(SLOT_BYTES);
    else this.budget.release(SLOT_BYTES);

    for (const aggregate of slot.series.values()) this.budget.release(aggregate.bytes);

    if (slot.database) this.databaseBudget.release(slot.database.bytes);

    for (const [key, measure] of slot.measures ?? []) {
      const id = metricOf(key);

      if (this.protectCore && coreMeasure(id, rpcOf(key))) this.budget.releaseProtected(measure.bytes);
      else if (databaseSeries(id)) this.databaseBudget.release(measure.bytes);
      else this.measureBudget.release(measure.bytes);
    }
  }

  expire(before: number) {
    while (this.evictOldest(before)) {}
  }

  between(start: number, end: number) {
    return this.slots.filter((slot): slot is Slot => Boolean(slot && slot.at >= start && slot.at < end));
  }
}
