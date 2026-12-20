import type { RpcCollector } from "./collector.ts";
import { Histogram, METRIC_DEFINITIONS } from "@canopy/domain/diagnostics";
import { databaseSeries } from "./database-block.ts";

const CAPACITY = 1024;
const STRIDE = 4;

/** Numeric samples only; no query, result, error, promise or finalizer can enter this buffer.
 * The 20 ms sampler normally drains it outside SQL completion. When a burst outruns the timer,
 * aggregate just the oldest entry to make room. Preserve FIFO order without a full synchronous drain.
 */
export class DatabaseMeasurements {
  readonly #values: Float64Array;
  #head = 0;
  #size = 0;

  constructor(readonly collector: RpcCollector) {
    this.#values = new Float64Array(collector.budget.reserve(CAPACITY * STRIDE * 8 + 512) ? CAPACITY * STRIDE : 0);
  }

  record(id: number, elapsed: number, error: boolean, rpc: number, monotonic: number) {
    const time = this.collector.measurementTime(monotonic);

    if (!this.#values.length) return this.#aggregate(id, elapsed, error, rpc, time);

    if (this.#size === CAPACITY) this.flush(1);
    const at = ((this.#head + this.#size++) % CAPACITY) * STRIDE;
    this.#values[at] = error ? -id : id;
    this.#values[at + 1] = elapsed;
    this.#values[at + 2] = rpc;
    this.#values[at + 3] = time;
  }

  flush(limit = CAPACITY) {
    for (let count = 0; this.#size && count < limit; count++) {
      const at = this.#head * STRIDE;
      const signed = this.#values[at]!;
      const id = Math.abs(signed);
      const elapsed = this.#values[at + 1]!;
      const rpc = this.#values[at + 2]!;
      const time = this.#values[at + 3]!;
      this.#head = (this.#head + 1) % CAPACITY;
      this.#size--;
      this.#aggregate(id, elapsed, signed < 0, rpc, time);
    }
  }

  #aggregate(id: number, elapsed: number, error: boolean, rpc: number, time: number) {
    const collector = this.collector;

    if (
      !collector.enabled ||
      !collector.gatewayEnabled ||
      !Number.isFinite(elapsed) ||
      elapsed < 0 ||
      !databaseSeries(id) ||
      !METRIC_DEFINITIONS.has(id)
    )
      return;
    const method = rpc && collector.methods.has(rpc) ? rpc : 0;
    const index = Histogram.timeIndex(elapsed);
    collector.short.recordDatabase(id, elapsed, error, method, time, index);
    collector.minutes.recordDatabase(id, elapsed, error, method, time, index);
  }
}
