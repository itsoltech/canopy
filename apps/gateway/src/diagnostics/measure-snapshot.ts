import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { METRIC_DEFINITIONS, Measure, metricOf, rpcOf, percentiles } from "@canopy/domain/diagnostics";
import type { RpcCollector } from "./collector.ts";
import { coreMeasure, type Slot } from "./buckets.ts";
import { databaseSeries } from "./database-block.ts";
import { databaseSnapshot } from "./database-snapshot.ts";

/** Uses the existing transient window budget; no second ring or hourly cache. */
export function measureSnapshot(collector: RpcCollector, minutes: number, hourly?: Slot, overviewOnly = false) {
  const now = collector.clock.utc();
  let width = 60_000;

  if (minutes === 1) width = 5000;

  if (minutes === 1440) width = 3_600_000;

  const start =
    minutes === 1440 ? Math.floor(now / width) * width : Math.floor(now / width) * width - minutes * 60_000 + width;

  const slots =
    minutes === 1
      ? collector.short.between(start, now + 1)
      : [...collector.minutes.between(start, now + 1), ...collector.historyMinutes.between(start, now + 1)];

  if (hourly) slots.push(hourly);
  const values = new Map<number, Measure>();
  let reserved = 0;

  let protectedBytes = 0;

  const reserve = (bytes: number, priority = false) => {
    if (!collector.windowBudget.reserve(bytes, priority)) {
      collector.budget.drop("memory");

      return false;
    }

    if (priority) protectedBytes += bytes;
    else reserved += bytes;

    return true;
  };

  const reserveCore = (bytes: number) => reserve(bytes, true);

  try {
    for (const slot of slots)
      for (const [key, value] of slot.measures ?? []) {
        // Overview exposes CPU only. Do not merge SQL distributions it would discard.
        if (rpcOf(key) || databaseSeries(metricOf(key)) || (overviewOnly && metricOf(key) !== 2)) continue;
        let measure = values.get(key);

        if (!measure) {
          const allocate = coreMeasure(metricOf(key), rpcOf(key)) ? reserveCore : reserve;

          if (!allocate(256)) continue;
          measure = new Measure(allocate);
          values.set(key, measure);
        }

        measure.merge(value);
      }

    const gatewayMeasures = [...values].map(([key, value]) => {
      const metricId = metricOf(key);

      return create(ui.DiagnosticsMeasureSchema, {
        metricId,
        distribution: value.histogram ? percentiles([value.histogram]) : undefined,
        events: value.events,
        errors: value.errors,
        mean: value.weight ? value.weightedSum / value.weight : value.last,
        max: value.max,
        last: value.last,
        sampledAtMs: value.sampledAtMs,
        observedSeconds: value.weight / 1000,
        historical:
          Number(value.sampledAtMs) < collector.startedAt || now - Number(value.sampledAtMs) > collector.freshnessMs,
        incomplete: value.incomplete,
      });
    });

    if (overviewOnly)
      return { gatewayMeasures, database: [], associated: new Map<number, ui.DiagnosticsDatabaseFamily[]>() };

    return { gatewayMeasures, ...databaseSnapshot(slots, reserve) };
  } finally {
    collector.windowBudget.releaseProtected(protectedBytes);
    collector.windowBudget.used -= reserved;
  }
}

export function restoreMeasures(
  slot: Slot,
  process: ui.DiagnosticsProcess,
  reserve: (bytes: number) => boolean,
  allowedRpc: (id: number) => boolean,
) {
  for (const series of process.measures) {
    if (!METRIC_DEFINITIONS.has(series.metricId) || (series.rpcMethodId && !allowedRpc(series.rpcMethodId))) continue;
    const key = series.metricId * 0x1_0000_0000 + series.rpcMethodId;
    let value = slot.measures?.get(key);

    if (!value) {
      if (!reserve(256)) continue;
      value = new Measure(reserve);
      slot.measures ??= new Map();
      slot.measures.set(key, value);
    }

    value.merge(series);
  }
}
