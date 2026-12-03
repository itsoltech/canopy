import { Context, Deferred, Effect, Fiber, Semaphore } from "effect";
import type { SqlClient, SqlConnection, SqlError } from "effect/sql";
import type { SqliteObservation } from "./index.ts";
import type { SqliteAccess } from "./read-routing.ts";
import { ReadChannel } from "./worker/channel.ts";
import { readConnection, readError } from "./worker/connection.ts";

const budget = Context.Reference<number>("canopy/db/read-budget-ms", { defaultValue: () => 0 });

export function withSqliteReadOffload(milliseconds = 5_000) {
  if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0 || milliseconds > 2_147_483_647)
    throw new RangeError("Invalid SQLite read budget");

  return Effect.provideService(budget, milliseconds);
}

type Snapshot = <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E | SqlError.SqlError, R>;

const snapshots = new WeakMap<SqlClient.SqlClient, Snapshot>();

/** One WAL snapshot across authorization, page selection and row materialization. */
export function withReadSnapshot<A, E, R>(sql: SqlClient.SqlClient, work: Effect.Effect<A, E, R>) {
  const snapshot = snapshots.get(sql);

  return snapshot ? Effect.updateService(snapshot(work), budget, (ms) => ms || 5_000) : sql.withTransaction(work);
}

export function sqliteReadWorker(
  path: string,
  client: SqlClient.SqlClient,
  readers: SqliteAccess,
  available: () => boolean,
  eligible: (sql: string) => boolean,
  observer?: SqliteObservation,
) {
  let opening: Promise<ReadChannel | undefined> | undefined;
  const stopped = Deferred.makeUnsafe<never, SqlError.SqlError>();

  const channel = Effect.suspend(() => {
    if (Deferred.isDoneUnsafe(stopped)) return Deferred.await(stopped);

    const started = (opening ??= ReadChannel.open(path)
      .then((value) => {
        observer?.workerCapacity?.(1);

        return value;
      })
      .catch(() => {
        console.warn("SQLite read worker could not start. Using the gateway SQLite connections.");

        return undefined;
      }));

    return Effect.promise(() => started);
  });

  const permits = Semaphore.makeUnsafe(1);

  const makeLease = (ch: ReadChannel) => {
    const lease = readConnection(ch, budget, eligible, () => observer?.budgetExceeded?.());

    const checkout: SqlConnection.Borrower = (work) =>
      Effect.raceFirst(permits.withPermit(Effect.suspend(() => work(lease.connection))), Deferred.await(stopped));

    const observed = observer?.borrow(checkout, "worker") ?? checkout;
    const borrow: SqlConnection.Borrower = (work) => observed(work).pipe(Effect.ensuring(Effect.sync(lease.end)));

    return { borrow, control: lease.control, end: lease.end };
  };

  const borrow: SqlConnection.Borrower = (work) =>
    Effect.flatMap(channel, (ch) => (ch ? makeLease(ch).borrow(work) : readers.borrower(work)));

  const snapshotConnections = new WeakSet<SqlConnection.Connection>();
  snapshots.set(client, (work) =>
    Effect.withFiber((fiber) => {
      const current = Context.getOrUndefined(fiber.context, client.transactionService);

      if (current && snapshotConnections.has(current[0])) return work;

      if (current || !available()) return client.withTransaction(work);

      return Effect.flatMap(channel, (ch) => {
        if (!ch || !available()) return client.withTransaction(work);
        const lease = makeLease(ch);

        return lease.borrow((conn) =>
          Effect.acquireUseRelease(
            lease.control("begin"),
            () => {
              snapshotConnections.add(conn);

              return Effect.provideService(work, client.transactionService, [conn, 0]);
            },
            () => {
              lease.end();

              return lease.control("release");
            },
          ),
        );
      });
    }),
  );
  const offloaded = { borrower: borrow, acquirer: readers.acquirer };

  return {
    route: (): SqliteAccess => (Fiber.getCurrent()?.getRef(budget) ? offloaded : readers),
    close: Effect.andThen(
      Deferred.fail(stopped, readError(new Error("SQLite read worker closed"))),
      Effect.promise(async () => {
        const ch = await opening;
        await ch?.close();
        observer?.workerCapacity?.(0);
        snapshots.delete(client);
      }),
    ),
  };
}
