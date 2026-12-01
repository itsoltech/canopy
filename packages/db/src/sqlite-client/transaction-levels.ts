import { Context, Effect, Option, Semaphore } from "effect";
import type { SqlClient } from "effect/sql";
import { sqliteCall } from "./execute.ts";
import { isTransactionControl } from "./statement-transaction.ts";

interface Level {
  readonly permit: Semaphore.Semaphore;
  open: boolean;
}

const unfinished = sqliteCall("commit", () => {
  throw new Error("SQLite transaction ended with unfinished work");
});

// A plain statement on a parent fiber must wait for its child's SAVEPOINT. Otherwise
// SQLite also rolls back the parent's independent statement when the child fails.
export function sqliteTransactionLevels(service: SqlClient.SqlClient["transactionService"]) {
  const current = Context.Reference<Level | undefined>(service.key + "/level", { defaultValue: () => undefined });

  function gated<A, E, R>(work: Effect.Effect<A, E, R>, sql?: string) {
    return Effect.withFiber((fiber) => {
      const level = fiber.getRef(current);

      // afterCommit inherits the registration context with the transaction service removed.
      // Its statements take a fresh lease, even when registered inside a nested savepoint.
      if (!level || !Context.getOrUndefined(fiber.context, service)) return work;

      return level.permit.withPermit(
        Effect.andThen(
          sqliteCall("execute", () => {
            if (!level.open) throw new Error("SQLite transaction scope has ended");

            if (sql && isTransactionControl(sql))
              throw new Error("Manual SQLite transaction control requires sql.reserve");
          }),
          work,
        ),
      );
    });
  }

  function transaction<A, E, R>(start: SqlClient.SqlClient["withTransaction"], work: Effect.Effect<A, E, R>) {
    return gated(
      Effect.suspend(() => {
        const level: Level = { permit: Semaphore.makeUnsafe(1), open: true };

        const body = work.pipe(
          Effect.provideService(current, level),
          Effect.ensuring(
            Effect.sync(() => {
              level.open = false;
            }),
          ),
          // A fork can outlive its parent's body. COMMIT would release every unfinished
          // savepoint, publishing its writes before the child could accept or reject them.
          Effect.tap(() =>
            Effect.flatMap(level.permit.withPermitsIfAvailable(1)(Effect.void), (idle) =>
              Option.isSome(idle) ? Effect.void : unfinished,
            ),
          ),
        );

        // The driver executes its own BEGIN, SAVEPOINT and cleanup outside the body's permit.
        return start(body).pipe(Effect.provideService(current, undefined));
      }),
    );
  }

  return { gated, transaction };
}

export type SqliteTransactionLevels = ReturnType<typeof sqliteTransactionLevels>;
