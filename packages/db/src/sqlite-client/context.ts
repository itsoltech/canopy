import { Context, Effect, Fiber } from "effect";
import type { SqlClient } from "effect/sql";

interface Setting {
  readonly transactionService: SqlClient.SqlClient["transactionService"];
  readonly name: string;
  readonly value: string;
  active: boolean;
}

const settings = Context.Reference<readonly Setting[]>("canopy/db/sqlite/trigger-settings", {
  defaultValue: () => [],
});

/** Grant one trigger exception only to statements in this transaction block. */
export function withSqliteContext<A, E, R>(
  sql: SqlClient.SqlClient,
  name: string,
  value: string,
  work: Effect.Effect<A, E, R>,
) {
  return sql.withTransaction(
    Effect.suspend(() => {
      const setting: Setting = { transactionService: sql.transactionService, name, value, active: true };

      return work.pipe(
        Effect.updateService(settings, (current) => [...current, setting]),
        // Forked fibers and afterCommit callbacks can retain their Effect context.
        Effect.ensuring(
          Effect.sync(() => {
            setting.active = false;
          }),
        ),
      );
    }),
  );
}

/** bun:sqlite invokes the trigger synchronously in the fiber executing its SQL statement. */
export function sqliteCurrentSetting(sql: SqlClient.SqlClient, name: string): string | null {
  const fiber = Fiber.getCurrent();

  if (!fiber || !Context.getOrUndefined(fiber.context, sql.transactionService)) return null;

  return (
    fiber
      .getRef(settings)
      .findLast(
        (setting) => setting.active && setting.transactionService === sql.transactionService && setting.name === name,
      )?.value ?? null
  );
}
