import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import {
  DATABASE_FAMILIES,
  DATABASE_PHASES,
  Measure,
  databaseMetric,
  measureKey,
  metricOf,
  percentiles,
  rpcOf,
} from "@canopy/domain/diagnostics";
import type { Slot } from "./buckets.ts";
import { databaseSeries, DatabaseTotals } from "./database-block.ts";

/** One active phase, the reusable bin totals and the global family index. */
const PHASE_SCRATCH = 16 * 1024;

export function databaseSnapshot(slots: Slot[], reserve: (bytes: number) => boolean) {
  const families = new Map<number, Set<number>>();
  const associated = new Map<number, ui.DiagnosticsDatabaseFamily[]>();
  let limited = false;

  function include(key: number) {
    // Reserve the global series first. Optional RPC detail cannot crowd out its own source.
    if (!families.size) {
      if (limited) return;

      if (!reserve(PHASE_SCRATCH)) {
        limited = true;

        return;
      }

      families.set(0, new Set());
    }

    const rpc = rpcOf(key);
    const family = Math.floor((metricOf(key) - 1000) / 8);
    let list = families.get(rpc);

    if (!list) {
      if (!reserve(256)) return;
      list = new Set();
      families.set(rpc, list);
    }

    if (!list.has(family) && (!rpc || reserve(64))) list.add(family);
  }

  for (const slot of slots) {
    if (slot.database) for (const key of slot.database.keys) include(key);

    if (slot.measures) for (const key of slot.measures.keys()) if (databaseSeries(metricOf(key))) include(key);
  }

  if (!families.size) return { associated, database: [] };
  const totals = new DatabaseTotals();

  function phaseSummary(key: number) {
    const merged = new Measure();

    for (const slot of slots) {
      slot.database?.add(key, totals);
      const live = slot.measures?.get(key);

      if (live) merged.merge(live);
    }

    if (totals.events) merged.merge(totals.take(key));

    return {
      distribution: percentiles(merged.histogram ? [merged.histogram] : []),
      errors: merged.errors,
      events: merged.events,
      incomplete: merged.incomplete,
    };
  }

  for (const [rpc, list] of families) {
    const results: ui.DiagnosticsDatabaseFamily[] = [];

    for (const family of DATABASE_FAMILIES) {
      if (!list.has(family.id)) continue;
      const phases = DATABASE_PHASES.map((phase) => phaseSummary(measureKey(databaseMetric(family.name, phase), rpc)));

      if (!phases.some((phase) => phase.events)) continue;
      results.push(
        create(ui.DiagnosticsDatabaseFamilySchema, {
          family: family.name,
          reserveMs: phases[0]!.distribution,
          executeMs: phases[1]!.distribution,
          releaseMs: phases[2]!.distribution,
          transactionMs: phases[3]!.distribution,
          reserveErrors: phases[0]!.errors,
          executeErrors: phases[1]!.errors,
          releaseErrors: phases[2]!.errors,
          transactionErrors: phases[3]!.errors,
          incomplete: phases.some((phase) => phase.incomplete),
        }),
      );
    }

    results.sort((a, b) => (b.executeMs?.p95 ?? 0) - (a.executeMs?.p95 ?? 0));
    associated.set(rpc, results.slice(0, 10));
  }

  const database = associated.get(0) ?? [];
  associated.delete(0);

  return { associated, database };
}
