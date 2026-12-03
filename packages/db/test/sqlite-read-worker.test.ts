import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { tempDir } from "@canopy/testing";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient, SqlError } from "effect/sql";
import { sqliteLayer, withReadSnapshot, withSqliteContext, withSqliteReadOffload } from "../src/sqlite-client/index.ts";

const directory = tempDir("canopy-read-worker-test-");

const sum = (sql: SqlClient.SqlClient, limit: number) => sql<{ total: number }>`WITH RECURSIVE n(i) AS
  (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${limit}) SELECT sum(i) AS total FROM n`;

function fixture(name: string, onWorker?: () => void) {
  const pools: string[] = [];
  const capacities: number[] = [];
  let expired = 0;
  const path = join(directory, name + ".sqlite");

  const runtime = ManagedRuntime.make(
    sqliteLayer(path, {
      observe: {
        reserve: (acquire) => acquire,
        transaction: (work) => work,
        borrow: (borrow, pool) => (work) =>
          borrow((conn) => {
            pools.push(pool);

            if (pool === "worker") onWorker?.();

            return work(conn);
          }),
        budgetExceeded: () => {
          expired++;
        },
        workerCapacity: (n) => capacities.push(n),
      },
    }),
  );

  return { runtime, pools, capacities, path, expired: () => expired };
}

test("a recursive WAL read lets the gateway handle timers; a timed-out VM drains before the next read", async () => {
  const { runtime, pools, capacities, expired, path } = fixture("budget");

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id)`);
    // Warm up outside the measurement. Failure to load the real worker must fail this test.
    const version = sql`SELECT sqlite_source_id()`.values;
    expect(await runtime.runPromise(version.pipe(withSqliteReadOffload()))).toEqual(await runtime.runPromise(version));
    expect(capacities).toEqual([1]);
    let ticks = 0;

    const timer = setInterval(() => {
      ticks++;
    }, 5);

    try {
      expect(await runtime.runPromise(sum(sql, 1_000_000).pipe(withSqliteReadOffload()))).toEqual([
        { total: 500000500000 },
      ]);
      expect(ticks).toBeGreaterThan(1);
    } finally {
      clearInterval(timer);
    }

    const timeout = await runtime.runPromise(sum(sql, 1_000_000_000).pipe(withSqliteReadOffload(30), Effect.flip));
    expect(timeout).toBeInstanceOf(SqlError.SqlError);
    expect(timeout.reason._tag).toBe("StatementTimeoutError");
    expect(expired()).toBe(1);
    expect(await runtime.runPromise(sql`SELECT 2`.values.pipe(withSqliteReadOffload()))).toEqual([[2]]);
    expect(pools.slice(-3)).toEqual(["worker", "worker", "worker"]);
  } finally {
    await runtime.dispose();
  }

  expect(capacities).toEqual([1, 0]);
  expect(existsSync(path + "-wal")).toBe(false);
  expect(existsSync(path + "-shm")).toBe(false);
});

test("offloaded reads preserve bindings, committed data and the writer's scoped trigger settings", async () => {
  const { runtime, pools } = fixture("settings");

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id)`);
    const value = 9007199254740993n;
    const bytes = Uint8Array.of(0, 128, 255);
    const date = new Date("2026-03-01T04:05:06.789Z");

    const rows = await runtime.runPromise(
      sql`SELECT ${date} AS stamp, ${bytes} AS bytes, ${value} AS id,
      ${null} AS nullable, canopy_json_equal(${'{"x":1}'},${'{"x":1}'}) AS same, ${"zażółć"} AS text`.raw.pipe(
        Effect.provideService(SqlClient.SafeIntegers, true),
        withSqliteReadOffload(),
      ),
    );

    expect(rows).toEqual([
      { stamp: "2026-03-01T04:05:06.789000Z", bytes, id: value, nullable: null, same: 1n, text: "zażółć" },
    ]);
    expect(pools.at(-1)).toBe("worker");
    await runtime.runPromise(
      withSqliteContext(
        sql,
        "canopy.test",
        "active",
        Effect.gen(function* () {
          yield* sql`INSERT INTO edits VALUES (3)`;
          expect(yield* sql`SELECT id,canopy_current_setting('canopy.test') FROM edits`.values).toEqual([
            [3, "active"],
          ]);
        }),
      ).pipe(withSqliteReadOffload()),
    );
    expect(
      await runtime.runPromise(
        sql`SELECT id,canopy_current_setting('canopy.test') FROM edits`.values.pipe(withSqliteReadOffload()),
      ),
    ).toEqual([[3, null]]);
    await runtime.runPromise(sql`SELECT last_insert_rowid()`.pipe(withSqliteReadOffload()));
    expect(pools.at(-1)).toBe("writer");
    await runtime.runPromise(sql`SELECT id FROM edits`);
    expect(pools.at(-1)).toBe("reader");
  } finally {
    await runtime.dispose();
  }
});

test("an offloaded snapshot keeps owner checks and page reads at the same commit", async () => {
  const { runtime, pools } = fixture("snapshot");

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id)`);
    await runtime.runPromise(sql`INSERT INTO edits VALUES (1)`);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();

    const page = runtime.runPromise(
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const before = yield* sql`SELECT id FROM edits`.values;
          entered.resolve();
          yield* Effect.promise(() => resume.promise);

          return [before, yield* sql`SELECT id FROM edits`.values];
        }),
      ),
    );

    try {
      await Promise.race([entered.promise, page]);
      expect(pools.at(-1)).toBe("worker");
      await runtime.runPromise(sql`UPDATE edits SET id=2`);
    } finally {
      resume.resolve();
      await page;
    }

    expect(await page).toEqual([[[1]], [[1]]]);
    expect(await runtime.runPromise(sql`SELECT id FROM edits`.values.pipe(withSqliteReadOffload()))).toEqual([[2]]);
  } finally {
    await runtime.dispose();
  }
});

test("closing the client interrupts an outstanding worker read and releases its WAL", async () => {
  const entered = Promise.withResolvers<void>();
  let watching = false;

  const { runtime, path, pools } = fixture("shutdown", () => {
    if (watching) entered.resolve();
  });

  const sql = await runtime.runPromise(SqlClient.SqlClient);

  try {
    await runtime.runPromise(sql`CREATE TABLE edits(id)`);
    await runtime.runPromise(sql`SELECT 1`.pipe(withSqliteReadOffload()));
    expect(pools.at(-1)).toBe("worker");
    watching = true;
    const pending = runtime.runPromiseExit(sum(sql, 1_000_000_000).pipe(withSqliteReadOffload(30_000)));
    await entered.promise;
    const queued = runtime.runPromiseExit(sql`SELECT 1`.pipe(withSqliteReadOffload()));
    await runtime.dispose();
    expect((await pending)._tag).toBe("Failure");
    expect((await queued)._tag).toBe("Failure");
    expect(existsSync(path + "-wal")).toBe(false);
    expect(existsSync(path + "-shm")).toBe(false);
  } finally {
    await runtime.dispose();
  }
});
