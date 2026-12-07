import type { BudgetRow, BudgetUpdate } from "./store-cache.ts";

const PERIOD = 60_000;
const LIMIT = 30;

/** REST search uses a minute window independently of the durable core and GraphQL budgets. */
export class GitHubSearchBudget {
  readonly #rows = new Map<string, BudgetRow>();

  read(user: string, now: number): BudgetRow {
    const row = this.#rows.get(user);

    if (row && Number(row.reset_at) > now) return row;

    const limit = row?.limit_count ?? LIMIT;

    return {
      used: 0,
      remaining: limit,
      limit_count: limit,
      reset_at: new Date(now + PERIOD),
      retry_at: row?.retry_at ?? new Date(now),
      failures: row?.failures ?? 0,
    };
  }

  record(user: string, row: BudgetRow, update: BudgetUpdate, now: number) {
    this.#rows.delete(user);
    this.#rows.set(user, {
      used: row.used + update.cost,
      remaining: update.remaining ?? Math.max(0, row.remaining - update.cost),
      limit_count: update.limit && update.limit > 0 ? update.limit : row.limit_count,
      reset_at: update.reset && update.reset > now ? new Date(update.reset) : row.reset_at,
      retry_at: new Date(update.retry ?? now),
      failures: update.failed ? row.failures + 1 : 0,
    });

    if (this.#rows.size > 128) this.#rows.delete(this.#rows.keys().next().value!);
  }

  exhausted(row: BudgetRow, background: boolean) {
    const reserve = background ? Math.ceil(row.limit_count * 0.2) : 0;

    return row.remaining <= reserve || row.used >= row.limit_count - reserve;
  }
}
