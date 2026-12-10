import type { SqlitePool } from "@canopy/db/sqlite-client";
import { PgClient, PgPool } from "@effect/sql-pg";
import { Effect, Exit, Layer, Scope, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, type SqlConnection, SqlError } from "effect/sql";
import { databaseMetric, type DatabaseFamily, type DatabasePhase } from "@canopy/domain/diagnostics";
import type { RpcCollector } from "./collector.ts";
import { QueryFamily, QueryRpc } from "./query-context.ts";
import type { DiagnosticsDatabaseRuntime } from "./ports.ts";
import { observed, ObservedConnection } from "./database-connection.ts";
import { observedBorrow } from "./database-borrow.ts";
import { DatabaseConnection, databaseBorrower } from "./database-driver.ts";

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
  stats: Effect.Effect<{ max: number; used: number; pending: number }> | undefined;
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

const CommitResult = Schema.Struct({ command: Schema.String });

/** Preserve PgClient's transaction controls on one native pool, including its scope-free borrow. */
export const observedSql = (monitor: DatabaseMonitor) =>
  Layer.effect(
    SqlClient.SqlClient,
    Effect.gen(function* () {
      const pool = yield* PgPool.PgPool;
      monitor.stats = pool.stats;

      const sql = yield* SqlClient.make({
        acquirer: observedReserve(
          Effect.map(pool.reserve, (connection) => new DatabaseConnection(connection)),
          monitor,
        ),
        borrower: observedBorrow(databaseBorrower(pool, monitor), monitor),
        compiler: PgClient.makeCompiler(),
        driver: "pg",
        spanAttributes: [],
        prepareTransactionControls: true,
        releaseSavepoint: (name) => `RELEASE SAVEPOINT ${name}`,
        commit: (connection) =>
          Effect.flatMap(connection.executeRaw("COMMIT", []), (result) =>
            Schema.decodeUnknownSync(CommitResult)(result).command === "ROLLBACK"
              ? Effect.fail(
                  new SqlError.SqlError({
                    reason: new SqlError.UnknownError({
                      operation: "commit",
                      cause: new Error("COMMIT rolled back an aborted transaction"),
                    }),
                  }),
                )
              : Effect.void,
          ),
        onCommitFailure: (connection) => Effect.ignore(connection.executeUnprepared("ROLLBACK", [], undefined)),
      });

      const transaction = sql.withTransaction;

      return Object.assign(sql, {
        withTransaction: <A, E, R>(work: Effect.Effect<A, E, R>) => observed(monitor, "transaction", transaction(work)),
      });
    }),
  ).pipe(Layer.provide(Reactivity.layer));
