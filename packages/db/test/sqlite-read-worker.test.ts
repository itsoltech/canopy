import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, spyOn, test } from "bun:test";
import { tempDir } from "@canopy/testing";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient, SqlError } from "effect/sql";
import { buildProgress } from "../src/sqlite-client/worker/build-progress.ts";
import { ReadChannel } from "../src/sqlite-client/worker/channel.ts";
import { sqliteLayer, withReadSnapshot, withSqliteContext, withSqliteReadOffload } from "../src/sqlite-client/index.ts";

const directory = tempDir("canopy-read-worker-test-");

const linuxX64Clang = process.platform === "linux" && process.arch === "x64" && Bun.which("clang");

test.skipIf(!linuxX64Clang || !Bun.which("ld.lld"))(
  "cross-builds the SQLite extension as a Linux ARM64 shared object",
  async () => {
    const path = await buildProgress(directory, "linux-arm64");
    const elf = Buffer.from(await Bun.file(path).arrayBuffer());
    expect(elf.subarray(0, 6)).toEqual(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1])); // ELF64, little endian
    expect(elf.readUInt16LE(16)).toBe(3); // ET_DYN
    expect(elf.readUInt16LE(18)).toBe(183); // EM_AARCH64
  },
);

test.skipIf(!linuxX64Clang || !Bun.which("lld-link"))(
  "cross-builds the SQLite extension as a Windows x64 DLL",
  async () => {
    const path = await buildProgress(directory, "windows-x64");
    const dll = Buffer.from(await Bun.file(path).arrayBuffer());
    const pe = dll.readUInt32LE(0x3c);
    expect(dll.toString("ascii", pe, pe + 4)).toBe("PE\0\0");
    expect(dll.readUInt16LE(pe + 4)).toBe(0x8664); // IMAGE_FILE_MACHINE_AMD64
    expect(dll.readUInt16LE(pe + 22) & 0x2000).toBe(0x2000); // IMAGE_FILE_DLL
  },
);

const sum = (sql: SqlClient.SqlClient, limit: number) => sql<{ total: number }>`WITH RECURSIVE n(i) AS
  (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${limit}) SELECT sum(i) AS total FROM n`;

function fixture(name: string, onWorker?: () => void, retryMs?: number) {
  const pools: string[] = [];
  const capacities: number[] = [];
  let expired = 0;
  const path = join(directory, name + ".sqlite");

  const runtime = ManagedRuntime.make(
    sqliteLayer(path, {
      ...(retryMs !== undefined && { readWorkerRetryMs: retryMs }),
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
    const start = performance.now();
    let last = start;
    let longestGap = 0;

    const timer = setInterval(() => {
      ticks++;
      const now = performance.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
    }, 5);

    try {
      expect(await runtime.runPromise(sum(sql, 2_000_000).pipe(withSqliteReadOffload()))).toEqual([
        { total: 2000001000000 },
      ]);
      const end = performance.now();
      expect(ticks).toBeGreaterThanOrEqual(4);
      expect(Math.max(longestGap, end - last)).toBeLessThan((end - start) * 0.8);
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

test("a dead worker falls back for the next read and reopens its WAL connection", async () => {
  const { runtime, pools, capacities } = fixture("crash", undefined, 0);
  const started: ReadChannel[] = [];
  const open = ReadChannel.open;

  const capture = spyOn(ReadChannel, "open").mockImplementation(async (...args) => {
    const channel = await open(...args);
    started.push(channel);

    return channel;
  });

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    const read = sql`SELECT 42`.values.pipe(withSqliteReadOffload());
    expect(await runtime.runPromise(read)).toEqual([[42]]);
    expect(started).toHaveLength(1);
    await started[0]!.terminate();
    expect(await runtime.runPromise(read)).toEqual([[42]]);
    expect(pools.at(-1)).toBe("reader");
    expect(await runtime.runPromise(read)).toEqual([[42]]);
    expect(pools.at(-1)).toBe("worker");
    expect(capacities).toEqual([1, 0, 1]);
  } finally {
    capture.mockRestore();
    await runtime.dispose();
  }
});

test("interrupting a fiber cancels its native read without closing the client", async () => {
  const started = Promise.withResolvers<void>();
  let running = false;

  const { runtime, pools, capacities, expired } = fixture("interrupt", () => {
    if (running) started.resolve();
  });

  const controller = new AbortController();

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    const read = sql`SELECT 2`.values.pipe(withSqliteReadOffload());
    await runtime.runPromise(read);
    running = true;

    const pending = runtime.runPromiseExit(sum(sql, 1_000_000_000).pipe(withSqliteReadOffload(30_000)), {
      signal: controller.signal,
    });

    await started.promise;
    await Bun.sleep(20);
    controller.abort();
    expect((await pending)._tag).toBe("Failure");
    expect(await runtime.runPromise(read)).toEqual([[2]]);
    expect(pools.at(-1)).toBe("worker");
    expect(capacities).toEqual([1]);
    expect(expired()).toBe(0);
  } finally {
    controller.abort();
    await runtime.dispose();
  }
});

test("a queued query exhausts its budget while a pinned read retains its permit", async () => {
  const { runtime, expired } = fixture("wait");
  const ready = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);

    const pinned = runtime.runPromise(
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* sql`SELECT 1`;
          ready.resolve();
          yield* Effect.promise(() => finish.promise);
        }),
      ),
    );

    try {
      await Promise.race([pinned, ready.promise]);
      const rejected = await runtime.runPromise(sql`SELECT 42`.pipe(withSqliteReadOffload(30), Effect.flip));
      expect(rejected.reason._tag).toBe("StatementTimeoutError");
      expect(expired()).toBe(1);
    } finally {
      finish.resolve();
      await pinned;
    }

    expect(await runtime.runPromise(sql`SELECT 42`.values.pipe(withSqliteReadOffload()))).toEqual([[42]]);
  } finally {
    await runtime.dispose();
  }
});

test("a timeout inside a snapshot rolls back before the same worker serves another snapshot", async () => {
  const { runtime, expired, capacities } = fixture("rollback");

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);

    const timeout = await runtime.runPromise(
      withReadSnapshot(sql, sum(sql, 1_000_000_000).pipe(withSqliteReadOffload(20))).pipe(Effect.flip),
    );

    expect(timeout.reason._tag).toBe("StatementTimeoutError");
    expect(expired()).toBe(1);
    expect(await runtime.runPromise(withReadSnapshot(sql, sql`SELECT 42`.values))).toEqual([[42]]);
    expect(capacities).toEqual([1]);
  } finally {
    await runtime.dispose();
  }
});

test("two WAL clients sharing the native extension interrupt only their own read", async () => {
  const first = fixture("independent-first");
  const second = fixture("independent-second");

  try {
    const [left, right] = await Promise.all([
      first.runtime.runPromise(SqlClient.SqlClient),
      second.runtime.runPromise(SqlClient.SqlClient),
    ]);

    const warm = (sql: SqlClient.SqlClient) =>
      sql`SELECT canopy_initial_read_flag()`.values.pipe(withSqliteReadOffload());

    expect(await Promise.all([first.runtime.runPromise(warm(left)), second.runtime.runPromise(warm(right))])).toEqual([
      [[null]],
      [[null]],
    ]);
    expect([first.pools.at(-1), second.pools.at(-1)]).toEqual(["worker", "worker"]);

    const [failure, rows] = await Promise.all([
      first.runtime.runPromise(sum(left, 1_000_000_000).pipe(withSqliteReadOffload(30), Effect.flip)),
      second.runtime.runPromise(sum(right, 2_000_000).pipe(withSqliteReadOffload())),
    ]);

    expect(failure.reason._tag).toBe("StatementTimeoutError");
    expect(rows).toEqual([{ total: 2_000_001_000_000 }]);
    expect([first.expired(), second.expired()]).toEqual([1, 0]);
  } finally {
    await Promise.all([first.runtime.dispose(), second.runtime.dispose()]);
  }
});
