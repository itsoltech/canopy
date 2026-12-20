import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Measure, metricOf, rpcOf } from "@canopy/domain/diagnostics";
import type { Slot } from "./buckets.ts";

// Two uint32 counters, four doubles and a bucket count. Each nonzero bucket
// fits its uint8 index and uint24 count in one word. Unusual or incomplete rows
// keep their original, full-width Measure. The sorted index costs 12 B per key.
const HEADER = 41;
const BLOCK = 512;

export function databaseSeries(id: number) {
  return id >= 1000 && id < 2000;
}

function packable(key: number, value: Measure) {
  const histogram = value.histogram;

  return (
    databaseSeries(metricOf(key)) &&
    histogram &&
    !value.incomplete &&
    !histogram.incomplete &&
    !value.weight &&
    !value.weightedSum &&
    !value.max &&
    !value.last &&
    value.events > 0n &&
    value.events <= 0xff_ffffn &&
    value.errors <= 0xff_ffffn &&
    value.sampledAtMs >= 0n &&
    value.sampledAtMs <= BigInt(Number.MAX_SAFE_INTEGER) &&
    histogram.indices.every((_, index) => histogram.countAt(index) <= 0xff_ffff)
  );
}

/** Immutable SQL timings for one closed interval. No wire encoding or quantization of durations. */
export class DatabaseBlock {
  readonly keys: Float64Array;
  readonly #offsets: Uint32Array;
  readonly #data: DataView;

  private constructor(length: number, count: number) {
    this.keys = new Float64Array(count);
    this.#offsets = new Uint32Array(count);
    this.#data = new DataView(new ArrayBuffer(length));
  }

  get bytes() {
    return BLOCK + this.keys.byteLength + this.#offsets.byteLength + this.#data.byteLength;
  }

  static pack(rows: Map<number, Measure>, available: number) {
    let length = 0;
    let released = 0;
    let count = 0;

    for (const [key, value] of rows) {
      if (!packable(key, value)) continue;
      length += HEADER + value.histogram!.indices.length * 4;
      released += value.bytes;
      count++;
    }

    const bytes = BLOCK + count * 12 + length;

    if (released <= bytes || bytes > available) return;
    const block = new DatabaseBlock(length, count);
    let next = 0;

    for (const [key, value] of rows) if (packable(key, value)) block.keys[next++] = key;
    block.keys.sort();

    let at = 0;

    for (let i = 0; i < count; i++) {
      const key = block.keys[i]!;
      block.#offsets[i] = at;
      at = block.#write(at, rows.get(key)!);
      rows.delete(key);
    }

    return { block, saved: released - block.bytes };
  }

  #write(at: number, value: Measure) {
    const histogram = value.histogram!;
    const count = histogram.indices.length;
    this.#data.setUint32(at, Number(value.events));
    this.#data.setUint32(at + 4, Number(value.errors));
    this.#data.setFloat64(at + 8, Number(value.sampledAtMs));
    this.#data.setFloat64(at + 16, histogram.min);
    this.#data.setFloat64(at + 24, histogram.max);
    this.#data.setFloat64(at + 32, histogram.sum);
    this.#data.setUint8(at + 40, count);
    at += HEADER;

    for (let i = 0; i < count; i++) {
      this.#data.setUint32(at, Number(histogram.countAt(i)) * 256 + histogram.indices[i]!);
      at += 4;
    }

    return at;
  }

  offset(key: number) {
    let lo = 0;
    let hi = this.keys.length;

    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const candidate = this.keys[mid]!;

      if (candidate === key) return this.#offsets[mid];

      if (candidate < key) lo = mid + 1;
      else hi = mid;
    }

    return undefined;
  }

  add(key: number, totals: DatabaseTotals) {
    let at = this.offset(key);

    if (at === undefined) return;
    totals.events += this.#data.getUint32(at);
    totals.errors += this.#data.getUint32(at + 4);
    totals.sampledAt = Math.max(totals.sampledAt, this.#data.getFloat64(at + 8));
    totals.min = Math.min(totals.min, this.#data.getFloat64(at + 16));
    totals.max = Math.max(totals.max, this.#data.getFloat64(at + 24));
    totals.sum = Math.min(Number.MAX_VALUE, totals.sum + this.#data.getFloat64(at + 32));
    const count = this.#data.getUint8(at + 40);
    at += HEADER;

    for (let i = 0; i < count; i++) {
      const pair = this.#data.getUint32(at);
      totals.counts[pair & 255]! += pair >>> 8;
      at += 4;
    }
  }
}

/** At most 122 slots with 24-bit counts fit exactly in number. Convert once per phase. */
export class DatabaseTotals {
  readonly counts = new Float64Array(130);
  events = 0;
  errors = 0;
  sampledAt = 0;
  min = Infinity;
  max = 0;
  sum = 0;

  take(key: number) {
    const row = create(ui.DiagnosticsMeasureAggregateSchema, {
      metricId: metricOf(key),
      rpcMethodId: rpcOf(key),
      events: BigInt(this.events),
      errors: BigInt(this.errors),
      sampledAtMs: BigInt(this.sampledAt),
      histogram: { min: Number.isFinite(this.min) ? this.min : undefined, max: this.max, sum: this.sum },
    });

    for (let i = 0; i < this.counts.length; i++) {
      if (!this.counts[i]) continue;
      row.histogram!.indices.push(i);
      row.histogram!.counts.push(BigInt(this.counts[i]!));
      this.counts[i] = 0;
    }

    this.events = this.errors = this.sampledAt = this.sum = this.max = 0;
    this.min = Infinity;

    return row;
  }
}

export function rollupMeasures(slot: Slot | undefined) {
  const values: ui.DiagnosticsMeasureAggregate[] = [];

  for (const [key, measure] of slot?.measures ?? []) {
    if (slot?.database?.offset(key) === undefined) values.push(measure.snapshot(metricOf(key), rpcOf(key)));
  }

  if (slot?.database) {
    const totals = new DatabaseTotals();

    for (const key of slot.database.keys) {
      slot.database.add(key, totals);
      const row = totals.take(key);
      const late = slot.measures?.get(key);

      if (late) {
        const merged = new Measure();
        merged.merge(row);
        merged.merge(late);
        values.push(merged.snapshot(row.metricId, row.rpcMethodId));
      } else values.push(row);
    }
  }

  return values;
}
