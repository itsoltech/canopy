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
import { sqliteLeases } from "./leases.ts";

import { sqliteTransactionLevels } from "./transaction-levels.ts";

export { detachSqliteLease } from "./lease-owner.ts";

export { sqliteTimestamp } from "./bindings.ts";

export { withSqliteContext } from "./context.ts";

export interface SqliteObservation {
  readonly reserve: (acquire: SqlConnection.Acquirer) => SqlConnection.Acquirer;
  readonly borrow: (borrow: SqlConnection.Borrower, connection: SqlConnection.Connection) => SqlConnection.Borrower;
  readonly transaction: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

export interface SqliteOptions {
  readonly existing?: boolean;
  readonly reentrancyTimeoutMs?: number;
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

      const { connection, owner, ...access } = sqliteLeases(
        db,
        transactionService,
        levels,
        options.reentrancyTimeoutMs ?? 10_000,
      );

      const observer = options.observe;
      const acquire = observer ? observer.reserve(access.acquirer) : access.acquirer;

      const reserve = Effect.tap(acquire, () => owner.reserve);

      const client = yield* SqlClient.make({
        ...access,
        transactionService,
        acquirer: reserve,
        transactionAcquirer: acquire,
        borrower: observer ? observer.borrow(access.borrower, connection) : access.borrower,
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

      return client;
    }),
  ).pipe(Layer.provide(Reactivity.layer));
