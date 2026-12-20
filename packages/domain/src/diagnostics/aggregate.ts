import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { addCount, MAX_COUNT, Histogram } from "./histogram.ts";

const OPTIONAL = ["requestBytes", "responseBytes", "firstMessage"] as const;

type Optional = (typeof OPTIONAL)[number];

const HISTOGRAM_BYTES = 144;

export class Aggregate {
  static readonly baseBytes = 1600 - OPTIONAL.length * HISTOGRAM_BYTES;
  started = 0n;
  completed = 0n;
  readonly codes = new BigUint64Array(17);
  readonly messageKinds = new BigUint64Array(8);
  readonly duration: Histogram;
  requestBytes?: Histogram;
  responseBytes?: Histogram;
  firstMessage?: Histogram;
  requestMessages = 0n;
  responseMessages = 0n;
  maxInFlight = 0;
  incomplete = false;
  slow = 0n;

  constructor(wide = false, reserve?: (bytes: number) => boolean) {
    this.duration = new Histogram(false, wide, reserve);
  }

  static restoreBytes(row: ui.DiagnosticsAggregate, current: Aggregate | undefined) {
    let bytes = current ? 0 : Aggregate.baseBytes;

    for (const name of ["duration", ...OPTIONAL] as const) {
      const histogram = row[name];

      if (!histogram || !(histogram.indices.length || histogram.sum || histogram.max)) continue;
      const previous = current?.[name];

      if (name !== "duration" && !previous) bytes += HISTOGRAM_BYTES;

      for (const index of histogram.indices) if (!previous?.indices.includes(index)) bytes += 48;
    }

    return bytes;
  }

  get bytes() {
    let bytes = Aggregate.baseBytes + this.duration.indices.length * 48;

    for (const name of OPTIONAL) {
      const histogram = this[name];

      if (histogram) bytes += HISTOGRAM_BYTES + histogram.indices.length * 48;
    }

    return bytes;
  }

  /** Public unary handlers never measure encoded payloads or time to first stream message. */
  distribution(name: Optional) {
    if (this[name]) return this[name];
    const { reserve, wide } = this.duration;

    if (reserve && !reserve(HISTOGRAM_BYTES)) {
      this.incomplete = true;

      return;
    }

    const histogram = new Histogram(name !== "firstMessage", wide, reserve);
    this[name] = histogram;

    return histogram;
  }

  get limited() {
    return (
      this.incomplete ||
      this.started === MAX_COUNT ||
      this.completed === MAX_COUNT ||
      this.requestMessages === MAX_COUNT ||
      this.responseMessages === MAX_COUNT ||
      this.slow === MAX_COUNT ||
      this.codes.includes(MAX_COUNT) ||
      this.messageKinds.includes(MAX_COUNT) ||
      this.duration.incomplete ||
      Boolean(this.requestBytes?.incomplete || this.responseBytes?.incomplete || this.firstMessage?.incomplete)
    );
  }

  snapshot(methodId: number) {
    return create(ui.DiagnosticsAggregateSchema, {
      methodId,
      started: this.started,
      completed: this.completed,
      codes: Array.from(this.codes),
      messageKinds: Array.from(this.messageKinds),
      duration: this.duration.snapshot(),
      requestBytes: this.requestBytes?.snapshot() ?? {},
      responseBytes: this.responseBytes?.snapshot() ?? {},
      firstMessage: this.firstMessage?.snapshot() ?? {},
      requestMessages: this.requestMessages,
      responseMessages: this.responseMessages,
      maxInFlight: this.maxInFlight,
      slow: this.slow,
      incomplete: this.limited,
    });
  }

  merge(value: ui.DiagnosticsAggregate | Aggregate) {
    this.started = addCount(this.started, value.started);
    this.completed = addCount(this.completed, value.completed);

    for (let i = 0; i < 17; i++) this.codes[i] = addCount(this.codes[i]!, value.codes[i] ?? 0n);

    for (let i = 0; i < 8; i++) this.messageKinds[i] = addCount(this.messageKinds[i]!, value.messageKinds[i] ?? 0n);

    if (value.duration) this.duration.merge(value.duration);

    for (const name of OPTIONAL) {
      const histogram = value[name];

      if (
        histogram &&
        (histogram.indices.length ||
          histogram.sum ||
          histogram.max ||
          (histogram instanceof Histogram && histogram.incomplete))
      )
        this.distribution(name)?.merge(histogram);
    }

    this.requestMessages = addCount(this.requestMessages, value.requestMessages);
    this.responseMessages = addCount(this.responseMessages, value.responseMessages);
    this.maxInFlight = Math.max(this.maxInFlight, value.maxInFlight);
    this.incomplete ||= value.incomplete;
    this.slow = addCount(this.slow, value.slow);
  }

  subtract(value: Aggregate) {
    this.started -= value.started;
    this.completed -= value.completed;

    for (let i = 0; i < 17; i++) this.codes[i] = this.codes[i]! - value.codes[i]!;

    for (let i = 0; i < 8; i++) this.messageKinds[i] = this.messageKinds[i]! - value.messageKinds[i]!;
    this.duration.subtract(value.duration);

    for (const name of OPTIONAL) {
      const histogram = value[name];

      if (histogram) this[name]?.subtract(histogram);
    }

    this.requestMessages -= value.requestMessages;
    this.responseMessages -= value.responseMessages;
    this.slow -= value.slow;
  }
}

export function mergeAggregates(values: readonly ui.DiagnosticsAggregate[], methodId: number) {
  const result = new Aggregate(true);

  for (const value of values) result.merge(value);

  return result.snapshot(methodId);
}

export function mergeCoverage(values: readonly ui.DiagnosticsCoverage[]) {
  const result: ui.DiagnosticsCoverage[] = [];

  for (const item of [...values].sort((a, b) => Number(a.startMs - b.startMs))) {
    const last = result.at(-1);

    if (last && item.startMs <= last.endMs) last.endMs = last.endMs > item.endMs ? last.endMs : item.endMs;
    else result.push(create(ui.DiagnosticsCoverageSchema, item));
  }

  return result;
}
