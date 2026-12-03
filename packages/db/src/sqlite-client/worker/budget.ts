import { SqlError } from "effect/sql";

export function readBudget(ms: number, exceeded: () => void, waited = 0) {
  const end = performance.now() + ms - waited;

  return {
    remaining: () => end - performance.now(),
    timeout: () => {
      exceeded();
      const message = `SQLite read exceeded its ${ms} ms budget`;

      return new SqlError.SqlError({
        reason: new SqlError.StatementTimeoutError({ operation: "execute", message, cause: new Error(message) }),
      });
    },
  };
}

export type ReadBudget = ReturnType<typeof readBudget>;
