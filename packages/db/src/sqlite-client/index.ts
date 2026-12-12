import { closeSync, openSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Database } from "bun:sqlite";
import { Context, Effect, Layer, Predicate } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, type SqlConnection, Statement } from "effect/sql";
import { registerSqliteSchemaFunctions } from "../sqlite-schema/functions.ts";
import { setSqliteReplicationDeferred } from "../sqlite-schema/behavior/replication.ts";
import { sqliteCurrentSetting } from "./context.ts";
import { retryBusy, sqliteCall } from "./execute.ts";
import { sqliteReadConnections, sqliteReaders } from "./read-pool.ts";
import { routedConnection, sqliteReadRouting, type SqliteAccess } from "./read-routing.ts";
import { sqliteLeases } from "./leases.ts";

import { sqliteTransactionLevels } from "./transaction-levels.ts";

import { ReadWorkerHost } from "./worker/host.ts";
import { sqliteReadWorker } from "./read-worker.ts";

export { messageExcerpt } from "./message-excerpt.ts";

export { withReadSnapshot, withSqliteReadOffload } from "./read-worker.ts";

export { detachSqliteLease } from "./lease-owner.ts";

export { sqliteTimestamp } from "./bindings.ts";

export { withSqliteContext } from "./context.ts";

export { sqliteReadConnections } from "./read-pool.ts";

export type SqlitePool = "reader" | "writer" | "worker";

export interface SqliteObservation {
  readonly workerCapacity?: (capacity: number) => void;
  readonly budgetExceeded?: () => void;
  readonly reserve: (acquire: SqlConnection.Acquirer, pool: SqlitePool) => SqlConnection.Acquirer;
  readonly borrow: (borrow: SqlConnection.Borrower, pool: SqlitePool) => SqlConnection.Borrower;
  readonly transaction: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

export interface SqliteOptions {
  readonly existing?: boolean;
  readonly readConnections?: number;
  readonly reentrancyTimeoutMs?: number;
  readonly readWorkerRetryMs?: number;
  readonly observe?: SqliteObservation;
}

function openDatabase(filePath: string, existing?: boolean): Database {
  if (!existing && filePath !== ":memory:") {
    // SQLite gives the WAL and shared-memory files the permissions of the database.
    try {
      closeSync(openSync(filePath, "wx", 0o600));
    } catch (cause) {
      if (!Predicate.hasProperty(cause, "code") || cause.code !== "EEXIST") throw cause;
    }
  }

  return new Database(filePath, { readwrite: true, strict: true });
}

export const sqliteLayer = (filePath: string, options: SqliteOptions = {}) =>
  Layer.effect(
    SqlClient.SqlClient,
    Effect.gen(function* () {
      const db = yield* Effect.acquireRelease(
        sqliteCall("connect", () => openDatabase(filePath, options.existing)),
        (database) => Effect.sync(() => database.close(true)),
      );

      const transactionService = Context.Service<
        SqlClient.TransactionConnection,
        SqlClient.TransactionConnection.Service
      >(`canopy/db/sqlite/transaction/${randomUUID()}`);

      const levels = sqliteTransactionLevels(transactionService);

      const timeout = options.reentrancyTimeoutMs ?? 10_000;
      const count = sqliteReadConnections(filePath, options.readConnections);
      const routing = sqliteReadRouting();

      const { owner, ...access } = sqliteLeases(
        db,
        transactionService,
        levels,
        timeout,
        count ? routing.writerStatement : undefined,
      );

      const observer = options.observe;
      const acquire = observer?.reserve(access.acquirer, "writer") ?? access.acquirer;
      const reserve = Effect.tap(acquire, () => owner.reserve);
      const writer = { acquirer: reserve, borrower: observer?.borrow(access.borrower, "writer") ?? access.borrower };
      let reader: (() => SqliteAccess) | undefined;

      const dispatch = routedConnection((sql) =>
        reader && !owner.active() && routing.eligible(sql) ? reader() : writer,
      );

      const client = yield* SqlClient.make({
        ...access,
        transactionService,
        acquirer: count ? Effect.succeed(dispatch) : reserve,
        transactionAcquirer: acquire,
        borrower: count ? (work) => work(dispatch) : writer.borrower,
        driver: "sqlite-bun",
        compiler: Statement.makeCompilerSqlite(),
        spanAttributes: [["db.system.name", "sqlite"]],
        begin: (conn, requested) => {
          if (requested !== undefined && !/^\s*BEGIN\s+IMMEDIATE(?:\s+TRANSACTION)?\s*;?\s*$/i.test(requested))
            return sqliteCall("begin", () => {
              throw new Error("Managed SQLite transactions require BEGIN IMMEDIATE");
            });

          return Effect.asVoid(conn.executeUnprepared("BEGIN IMMEDIATE", [], undefined));
        },
        commit: (conn) => retryBusy(conn.executeUnprepared("COMMIT", [], undefined)).pipe(Effect.asVoid),
        releaseSavepoint: (name) => `RELEASE SAVEPOINT ${name}`,
      });

      const transaction = client.withTransaction;
      Object.assign(client, {
        reserve,
        withTransaction: <A, E, R>(work: Effect.Effect<A, E, R>) => {
          const scoped = levels.transaction(transaction, owner.owned(work));

          return observer ? observer.transaction(scoped) : scoped;
        },
      });

      yield* sqliteCall("configure", () => {
        registerSqliteSchemaFunctions(db, (name) => sqliteCurrentSetting(client, name));
        setSqliteReplicationDeferred(db, true);
        db.run("PRAGMA busy_timeout = 0");
        db.run("PRAGMA foreign_keys = ON");
        db.run("PRAGMA synchronous = FULL");
      });
      yield* retryBusy(
        sqliteCall("configure", () => {
          const result = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = WAL").get();

          if (result?.journal_mode !== (filePath === ":memory:" ? "memory" : "wal"))
            throw new Error("SQLite could not enable the requested journal mode");
        }),
      );

      if (count) {
        yield* retryBusy(sqliteCall("configure", () => routing.initialize(db)));

        const pool = yield* sqliteReaders(filePath, count, timeout, transactionService, levels, (name) =>
          sqliteCurrentSetting(client, name),
        );

        const readers = observer
          ? { acquirer: observer.reserve(pool.acquirer, "reader"), borrower: observer.borrow(pool.borrower, "reader") }
          : pool;

        const sourceId = db.query<{ id: string }, []>("SELECT sqlite_source_id() AS id").get()!.id;

        const worker = sqliteReadWorker(
          new ReadWorkerHost(filePath, sourceId, options.readWorkerRetryMs ?? 5_000, observer),
          timeout,
          client,
          readers,
          () => !owner.active() && routing.shared(),
          routing.eligible,
          observer,
        );

        reader = worker.route;
        yield* Effect.addFinalizer(() => worker.close);
      }

      return client;
    }),
  ).pipe(Layer.provide(Reactivity.layer));
