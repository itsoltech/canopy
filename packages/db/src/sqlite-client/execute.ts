import { SQLiteError } from "bun:sqlite";
import { Effect, Schedule } from "effect";
import { SqlError } from "effect/sql";

export const sqliteCall = <A>(operation: string, run: () => A) =>
  Effect.try({
    try: run,
    catch: (cause) => new SqlError.SqlError({ reason: SqlError.classifySqliteError(cause, { operation }) }),
  });

// The native busy handler blocks Bun's event loop, including the fiber that could release the lock.
const busySchedule = Schedule.spaced("20 millis").pipe(Schedule.upTo({ duration: "5 seconds" }));

export const retryBusy = <A>(work: Effect.Effect<A, SqlError.SqlError>) =>
  Effect.retry(work, {
    schedule: busySchedule,
    while: ({ reason }) =>
      reason.cause instanceof SQLiteError &&
      (reason.cause.errno & 255) === 5 &&
      reason.cause.code !== "SQLITE_BUSY_SNAPSHOT",
  });
