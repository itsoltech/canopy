import { create, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { WORKER_METRIC_IDS, METRIC_DEFINITIONS, sanitizeStorage } from "@canopy/domain/diagnostics";

export function validHistogram(histogram: ui.DiagnosticsHistogram) {
  return (
    histogram.indices.length <= 130 &&
    histogram.indices.length === histogram.counts.length &&
    histogram.indices.every((index, at) => index <= 129 && (!at || index > histogram.indices[at - 1]!)) &&
    histogram.counts.every((count) => count > 0n && count <= 0xffff_ffffn) &&
    [histogram.sum, histogram.max, histogram.min ?? 0].every((v) => Number.isFinite(v) && v >= 0) &&
    (histogram.min ?? 0) <= histogram.max
  );
}

export function cleanHistogram(value: ui.DiagnosticsHistogram) {
  return create(ui.DiagnosticsHistogramSchema, {
    indices: [...value.indices],
    counts: [...value.counts],
    sum: value.sum,
    max: value.max,
    ...(value.min !== undefined && { min: value.min }),
  });
}

export function reportBytes(value: ui.WorkerLinkDiagnostics) {
  const histogramBytes = (row: ui.DiagnosticsHistogram | undefined) => (row ? 144 + row.indices.length * 48 : 0);

  return (
    4096 +
    (value.storage ? 1024 : 0) +
    (value.hostResources ? 768 : 0) +
    histogramBytes(value.rtt) +
    histogramBytes(value.jitter) +
    value.measures.reduce((sum, row) => sum + 256 + histogramBytes(row.histogram), 0)
  );
}

/** A scan can predate this batch; carry its age to the gateway clock without trusting wall-clock sync. */
export function workerStorage(value: ui.WorkerLinkDiagnostics) {
  const storage = sanitizeStorage(value.storage);

  if (!storage || !["worker", "desktop"].includes(storage.component) || storage.sampledAtMs > value.endMs) return;

  return storage;
}

/** Rebuild at the untrusted WorkerLink boundary: no unknown fields, text or RPC identities survive. */
export function workerMeasures(value: ui.WorkerLinkDiagnostics) {
  if (value.measures.length > 64 || toBinary(ui.WorkerLinkDiagnosticsSchema, value).length > 32 * 1024) return;
  const seen = new Set<number>();
  const measures: ui.DiagnosticsMeasureAggregate[] = [];

  for (const row of value.measures) {
    const histogram = row.histogram;

    if (
      !WORKER_METRIC_IDS.has(row.metricId) ||
      seen.has(row.metricId) ||
      row.rpcMethodId ||
      ![row.weight, row.weightedSum, row.max, row.last].every((v) => Number.isFinite(v) && v >= 0) ||
      row.weight > 60_000 ||
      row.events > 0xffff_ffffn ||
      row.errors > row.events ||
      row.sampledAtMs < value.startMs ||
      row.sampledAtMs > value.endMs
    )
      return;
    const kind = METRIC_DEFINITIONS.get(row.metricId)!.kind;

    if (
      histogram &&
      (!validHistogram(histogram) ||
        kind !== "timing" ||
        histogram.counts.reduce((sum, count) => sum + count, 0n) > row.events)
    )
      return;

    if (kind !== "gauge" && (row.weight || row.weightedSum || row.max || row.last)) return;
    seen.add(row.metricId);
    measures.push(
      create(ui.DiagnosticsMeasureAggregateSchema, {
        metricId: row.metricId,
        events: row.events,
        errors: row.errors,
        weight: row.weight,
        weightedSum: row.weightedSum,
        max: row.max,
        last: row.last,
        sampledAtMs: row.sampledAtMs,
        incomplete: row.incomplete,
        histogram: histogram ? cleanHistogram(histogram) : undefined,
      }),
    );
  }

  return measures;
}

function capacity(value: ui.HostCapacity | undefined) {
  if (!value || !value.totalBytes || value.availableBytes > value.totalBytes) return;

  return create(ui.HostCapacitySchema, { availableBytes: value.availableBytes, totalBytes: value.totalBytes });
}

/** Keep valid readings independently, discarding any unknown fields from workers and linked gateways. */
export function hostResources(value: ui.WorkerHostResources | undefined) {
  if (!value || !Number.isFinite(value.sampleAgeMs) || value.sampleAgeMs < 0 || value.sampleAgeMs > 90_000) return;
  const { cpuPercent, sampleAgeMs } = value;
  const memory = capacity(value.memory);
  const disk = capacity(value.disk);
  const cpu = cpuPercent !== undefined && cpuPercent >= 0 && cpuPercent <= 100 ? cpuPercent : undefined;

  if (cpu === undefined && !memory && !disk) return;

  return create(ui.WorkerHostResourcesSchema, { cpuPercent: cpu, memory, disk, sampleAgeMs });
}
