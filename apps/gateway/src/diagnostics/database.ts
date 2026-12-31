import type { SqlitePool } from "@canopy/db/sqlite-client";
import { Effect, Exit, Scope } from "effect";
import type { SqlConnection } from "effect/sql";
import { databaseMetric, type DatabaseFamily, type DatabasePhase } from "@canopy/domain/diagnostics";
import type { RpcCollector } from "./collector.ts";
import { QueryFamily, QueryRpc } from "./query-context.ts";
import type { DiagnosticsDatabaseRuntime } from "./ports.ts";
import { ObservedConnection } from "./database-connection.ts";

const monitors = new WeakMap<object, DatabaseMonitor>();

export const bindDatabaseMonitor = (runtime: DiagnosticsDatabaseRuntime, monitor: DatabaseMonitor) =>
  monitors.set(runtime, monitor);

export const databaseMonitor = (runtime: DiagnosticsDatabaseRuntime) => monitors.get(runtime);

export class PoolGauges {
  waiting = 0;
  occupied = 0;
  peakWaiting = 0;
  peakOccupied = 0;

  constructor(public capacity: number) {}

  update(waiting: number, occupied: number) {
    this.waiting += waiting;
    this.occupied += occupied;
    this.peakWaiting = Math.max(this.peakWaiting, this.waiting);
    this.peakOccupied = Math.max(this.peakOccupied, this.occupied);
  }
}

export class DatabaseMonitor extends PoolGauges {
  collector: RpcCollector | undefined;
  sqlite: Record<SqlitePool, PoolGauges> | undefined;

  constructor() {
    super(10);
  }

  configureSqlite(readers: number) {
    this.sqlite = { reader: new PoolGauges(readers), writer: new PoolGauges(1), worker: new PoolGauges(0) };
    this.capacity = readers + 1;
  }

  workerCapacity(capacity: number) {
    if (!this.sqlite) return;
    this.capacity += capacity - this.sqlite.worker.capacity;
    this.sqlite.worker.capacity = capacity;
  }

  lease(waiting: number, occupied: number, pool?: SqlitePool) {
    this.update(waiting, occupied);

    if (pool) this.sqlite?.[pool].update(waiting, occupied);
  }

  get enabled() {
    return Boolean(this.collector?.enabled && this.collector.gatewayEnabled);
  }

  record(family: DatabaseFamily, phase: DatabasePhase, start: number, error: boolean, rpc: number) {
    const now = performance.now();
    this.collector?.recordDatabase(databaseMetric(family, phase), now - start, error, rpc, now);
  }
}

/** A lease finalizer owns its scope, never the acquisition result or statement callback. */
function releaseLease(
  child: Scope.Closeable,
  monitor: DatabaseMonitor,
  family: DatabaseFamily,
  rpc: number,
  pool?: SqlitePool,
) {
  return <A, E>(exit: Exit.Exit<A, E>) =>
    Effect.suspend(() => {
      const start = performance.now();

      return Scope.close(child, exit).pipe(
        Effect.onExit((release) =>
          Effect.sync(() => {
            monitor.lease(0, -1, pool);
            monitor.record(family, "release", start, Exit.isFailure(release), rpc);
          }),
        ),
      );
    });
}

/** A child scope isolates release time from lease lifetime, including failed finalizers. */
export function observedReserve(
  acquire: SqlConnection.Acquirer,
  monitor: DatabaseMonitor,
  pool?: SqlitePool,
): SqlConnection.Acquirer {
  return Effect.withFiber((fiber) => {
    if (!monitor.enabled) return acquire;
    const family = fiber.getRef(QueryFamily);
    const rpc = fiber.getRef(QueryRpc);

    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const child = yield* Scope.make();
        const start = performance.now();
        monitor.lease(1, 0, pool);
        const result = yield* Effect.exit(restore(acquire.pipe(Effect.provideService(Scope.Scope, child))));
        monitor.lease(-1, 0, pool);
        monitor.record(family, "reserve", start, Exit.isFailure(result), rpc);

        if (Exit.isFailure(result)) {
          yield* Scope.close(child, result);

          return yield* Effect.failCause(result.cause);
        }

        monitor.lease(0, 1, pool);
        yield* Effect.addFinalizer(releaseLease(child, monitor, family, rpc, pool));

        return new ObservedConnection(result.value, monitor);
      }),
    );
  });
}
