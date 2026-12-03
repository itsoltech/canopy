import { existsSync, unlinkSync } from "node:fs";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { tempDir } from "@canopy/testing";
import { Deferred, Effect, Fiber, ManagedRuntime, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { detachSqliteLease, sqliteLayer, withSqliteContext } from "../src/sqlite-client/index.ts";

const directory = tempDir("canopy-sqlite-client-");
const immediate = { startImmediately: true };

test("a fresh runtime call cannot reacquire its own SQLite lease", async () => {
  const runtime = ManagedRuntime.make(sqliteLayer(":memory:", { reentrancyTimeoutMs: 50 }));
  const peer = ManagedRuntime.make(sqliteLayer(":memory:"));

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    const read = () => runtime.runPromise(sql`SELECT 1`.values);

    const nested = Effect.promise(async () => {
      await Promise.resolve();
      await expect(read()).rejects.toThrow("Cannot reacquire the SQLite connection");
      await expect(runtime.runPromise(sql.withTransaction(sql`SELECT 1`))).rejects.toThrow("Cannot reacquire");
      expect(await peer.runPromise(SqlClient.SqlClient.use((other) => other`SELECT 2`.values))).toEqual([[2]]);
    });

    // A real timed-out waiter is also a barrier: the detached read outlives the same threshold.
    const { independent } = await runtime.runPromise(
      sql.withTransaction(
        Effect.promise(async () => {
          const independent = detachSqliteLease(read);
          await expect(runtime.runPromise(Effect.uninterruptible(Effect.scoped(sql.reserve)))).rejects.toThrow(
            "Cannot reacquire",
          );

          return { independent };
        }),
      ),
    );

    expect(await independent).toEqual([[1]]);
    let afterCommit: readonly (readonly unknown[])[] | undefined;
    await runtime.runPromise(
      sql.withTransaction(
        sql.withTransaction(
          Effect.andThen(
            nested,
            sql.afterCommit(
              Effect.promise(async () => {
                afterCommit = await read();
              }),
            ),
          ),
        ),
      ),
    );
    expect(afterCommit).toEqual([[1]]);
    await runtime.runPromise(Effect.scoped(Effect.andThen(sql.reserve, nested)));

    expect(await Promise.all([read(), read()])).toEqual([[[1]], [[1]]]);
  } finally {
    await peer.dispose();
    await runtime.dispose();
  }
});

test("timer, microtask and synchronous listener can queue for a lease before its transaction commits", async () => {
  const queued = Promise.withResolvers<void>();
  let waiting = 0;
  let recording = false;

  const runtime = ManagedRuntime.make(
    sqliteLayer(":memory:", {
      observe: {
        transaction: (work) => work,
        reserve: (acquire) => acquire,
        borrow: (borrow) => (work) =>
          Effect.suspend(() => {
            if (recording && ++waiting === 3) queued.resolve();

            return borrow(work);
          }),
      },
    }),
  );

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id INTEGER)`);
    const callbacks: Promise<readonly (readonly unknown[])[]>[] = [];
    await runtime.runPromise(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO edits VALUES (42)`;
          yield* Effect.promise(() => {
            recording = true;

            const read = () => {
              callbacks.push(runtime.runPromise(sql`SELECT id FROM edits`.values));
            };

            const events = new EventEmitter();
            events.once("read", read);
            events.emit("read");
            queueMicrotask(read);
            setTimeout(read, 0);

            return queued.promise;
          });
        }),
      ),
    );
    expect(await Promise.all(callbacks)).toEqual([[[42]], [[42]], [[42]]]);
  } finally {
    await runtime.dispose();
  }
});

test("a queued reservation keeps its permit until its own scope closes", async () => {
  const runtime = ManagedRuntime.make(sqliteLayer(":memory:"));
  const entered = Promise.withResolvers<void>();
  const acquired = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id INTEGER)`);

    const reserve = Effect.scoped(
      Effect.gen(function* () {
        entered.resolve();
        const connection = yield* sql.reserve;
        yield* connection.executeUnprepared("BEGIN IMMEDIATE", [], undefined);
        yield* connection.executeUnprepared("INSERT INTO edits VALUES (42)", [], undefined);
        acquired.resolve();
        yield* Effect.promise(() => finish.promise);
        yield* connection.executeUnprepared("COMMIT", [], undefined);
      }),
    );

    const { writer } = await runtime.runPromise(
      sql.withTransaction(
        Effect.promise(async () => {
          const writer = runtime.runPromise(reserve);
          await entered.promise;

          return { writer };
        }),
      ),
    );

    await acquired.promise;
    // The reservation's release rolls back unfinished manual transactions before lending the permit.
    const read = runtime.runPromise(sql`SELECT id FROM edits`.values);
    finish.resolve();
    await writer;
    expect(await read).toEqual([[42]]);
  } finally {
    finish.resolve();
    await runtime.dispose();
  }
});

test("disabling WAL readers queues independent promises and detached descendants on the writer", async () => {
  const runtime = ManagedRuntime.make(sqliteLayer(join(directory, "writer-only.sqlite"), { readConnections: 0 }));
  const entered = Promise.withResolvers<void>();
  const resumeOwner = Promise.withResolvers<void>();
  const committed = Promise.withResolvers<void>();

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id INTEGER)`);
    const read = () => runtime.runPromise(sql`SELECT id FROM edits`.values);

    const owner = runtime.runPromise(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO edits VALUES (42)`;

          return yield* Effect.promise(async () => {
            const detached = committed.promise.then(read);
            entered.resolve();
            await resumeOwner.promise;

            return { detached };
          });
        }),
      ),
    );

    await entered.promise;
    const waiter = read();
    resumeOwner.resolve();
    const [result, rows] = await Promise.all([owner, waiter]);
    committed.resolve();
    expect(rows).toEqual([[42]]);
    expect(await result.detached).toEqual([[42]]);
  } finally {
    resumeOwner.resolve();
    committed.resolve();
    await runtime.dispose();
  }
});

test("outside reads and writes wait for an interrupted owner's transaction to roll back", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE messages (owner TEXT NOT NULL, body TEXT NOT NULL)`;
        const inserted = yield* Deferred.make<void>();

        const transaction = yield* Effect.forkChild(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO messages VALUES ('alice', 'uncommitted')`;
              yield* Deferred.succeed(inserted, undefined);
              yield* Effect.never;
            }),
          ),
        );

        yield* Deferred.await(inserted);
        const read = yield* Effect.forkChild(sql`SELECT body FROM messages WHERE owner = 'alice'`, immediate);
        const write = yield* Effect.forkChild(sql`INSERT INTO messages VALUES ('bob', 'independent')`, immediate);
        yield* Fiber.interrupt(transaction);
        expect(yield* Fiber.join(read)).toEqual([]);
        yield* Fiber.join(write);
        expect(yield* sql`SELECT owner, body FROM messages`).toEqual([{ owner: "bob", body: "independent" }]);
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("rolling back one savepoint preserves a concurrent sibling and outer writes", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE entries (id INTEGER PRIMARY KEY)`;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO entries VALUES (1)`;
            const entered = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();

            const failed = yield* Effect.forkChild(
              sql
                .withTransaction(
                  Effect.gen(function* () {
                    yield* sql`INSERT INTO entries VALUES (2)`;
                    yield* Deferred.succeed(entered, undefined);
                    yield* Deferred.await(release);

                    return yield* Effect.fail("discard");
                  }),
                )
                .pipe(Effect.flip),
            );

            yield* Deferred.await(entered);

            const sibling = yield* Effect.forkChild(
              sql.withTransaction(sql`INSERT INTO entries VALUES (3)`),
              immediate,
            );

            const direct = yield* Effect.forkChild(sql`INSERT INTO entries VALUES (4)`, immediate);
            yield* Deferred.succeed(release, undefined);
            expect(yield* Fiber.join(failed)).toBe("discard");
            yield* Fiber.join(sibling);
            yield* Fiber.join(direct);
          }),
        );
        expect(yield* sql`SELECT id FROM entries ORDER BY id`.values).toEqual([[1], [3], [4]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("a deferred owner FK violation rolls back every write before connection reuse", async () => {
  const file = join(directory, "foreign-keys.sqlite");
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        expect(yield* sql`PRAGMA journal_mode`.values).toEqual([["wal"]]);
        expect(yield* sql`PRAGMA synchronous`.values).toEqual([[2]]);
        yield* sql`CREATE TABLE owners (id TEXT PRIMARY KEY)`;
        yield* sql`CREATE TABLE projects (owner TEXT REFERENCES owners(id) DEFERRABLE INITIALLY DEFERRED)`;
        yield* sql`INSERT INTO owners VALUES ('alice')`;
        const error = yield* Effect.flip(sql.withTransaction(sql`INSERT INTO projects VALUES ('alice'), ('missing')`));
        expect(error.reason._tag).toBe("ConstraintError");
        yield* sql`INSERT INTO projects VALUES ('alice')`;
      }),
    ).pipe(Effect.provide(sqliteLayer(file))),
  );
  // A second open sees exactly the successfully committed insert.
  using reopened = new Database(file, { readonly: true });
  expect(reopened.query("SELECT owner FROM projects").values()).toEqual([["alice"]]);
});

test("returning while a child savepoint is unfinished rolls back before the next request", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE edits (owner TEXT, note TEXT)`;
        const inserted = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const closed = yield* Deferred.make<void>();

        const error = yield* Effect.flip(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO edits VALUES ('alice','draft')`;
              yield* Effect.forkChild(
                sql
                  .withTransaction(
                    Effect.gen(function* () {
                      yield* sql`INSERT INTO edits VALUES ('alice','unapproved')`;
                      yield* Deferred.succeed(inserted, undefined);
                      yield* Deferred.await(release);

                      return yield* Effect.fail("discard");
                    }),
                  )
                  .pipe(Effect.ensuring(Deferred.succeed(closed, undefined))),
              );
              yield* Deferred.await(inserted);
            }),
          ),
        );

        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO edits VALUES ('bob','approved')`;
            yield* Deferred.succeed(release, undefined);
            yield* Deferred.await(closed);
          }),
        );
        expect(yield* sql`SELECT owner,note FROM edits`.values).toEqual([["bob", "approved"]]);
        expect(error.reason.cause).toEqual(new Error("SQLite transaction ended with unfinished work"));
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("a competing writer can release its lock while BEGIN IMMEDIATE retries", async () => {
  const file = join(directory, "writers.sqlite");
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE entries (id INTEGER PRIMARY KEY)`;
        using other = new Database(file, { readwrite: true });
        other.run("BEGIN IMMEDIATE");
        let attempts = 0;

        const writer = yield* Effect.forkChild(
          sql.withTransaction(
            Effect.gen(function* () {
              attempts++;
              yield* sql`INSERT INTO entries VALUES (2)`;
            }),
          ),
          immediate,
        );

        expect(attempts).toBe(0);
        other.run("INSERT INTO entries VALUES (1)");
        other.run("COMMIT");
        yield* Fiber.join(writer);
        expect(attempts).toBe(1);
        expect(yield* sql`SELECT id FROM entries ORDER BY id`.values).toEqual([[1], [2]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(file))),
  );
});

test("an omitted owner binding cannot reuse a cached owner from another request", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE projects (owner TEXT PRIMARY KEY, title TEXT NOT NULL)`;
        yield* sql`INSERT INTO projects VALUES ('alice', 'A'), ('bob', 'B')`;
        const lookup = "SELECT title FROM projects WHERE owner = ?";
        expect(yield* sql.unsafe(lookup, ["alice"])).toEqual([{ title: "A" }]);
        const error = yield* Effect.flip(sql.unsafe(lookup));
        expect(error.reason.cause).toBeInstanceOf(RangeError);
        expect(yield* sql.unsafe(lookup, ["bob"])).toEqual([{ title: "B" }]);

        const numbered = `SELECT title, '$1' AS literal FROM projects
          WHERE owner = $2 AND title <> $1 AND owner = $2 /* $4 */`;

        expect(yield* sql.unsafe(numbered, ["alice", "bob"])).toEqual([{ title: "B", literal: "$1" }]);
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("a caught native rollback cannot turn later transaction writes into autocommits", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE entries (id INTEGER PRIMARY KEY)`;

        const error = yield* Effect.flip(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO entries VALUES (1)`;

              const conflict = yield* sql`INSERT OR ROLLBACK INTO entries VALUES (1)`.pipe(
                Effect.match({ onSuccess: () => undefined, onFailure: (failure) => failure.reason._tag }),
              );

              expect(conflict).toBe("ConstraintError");
              yield* sql`INSERT INTO entries VALUES (2)`;
            }),
          ),
        );

        expect(error.reason.cause).toEqual(new Error("SQLite rolled back the active transaction"));
        expect(yield* sql`SELECT id FROM entries`.values).toEqual([]);
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("releasing an unfinished reservation cannot lend its uncommitted writes to another request", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE entries (id INTEGER PRIMARY KEY)`;

        const previous = yield* Effect.scoped(
          Effect.gen(function* () {
            const reserved = yield* sql.reserve;
            yield* reserved.executeUnprepared("BEGIN IMMEDIATE", [], undefined);
            yield* reserved.executeUnprepared("INSERT INTO entries VALUES (1)", [], undefined);

            return reserved;
          }),
        );

        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO entries VALUES (2)`;
            const stale = yield* Effect.flip(previous.executeUnprepared("SELECT id FROM entries", [], undefined));
            expect(stale.reason.cause).toEqual(new Error("SQLite reservation has ended"));
            const earlyCommit = yield* Effect.flip(sql`COMMIT`);
            expect(earlyCommit.reason.cause).toEqual(
              new Error("Manual SQLite transaction control requires sql.reserve"),
            );
          }),
        );
        expect(yield* sql`SELECT id FROM entries ORDER BY id`.values).toEqual([[2]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("a trigger override cannot authorize a sibling or a subsequent request", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE changes (owner TEXT NOT NULL, note TEXT NOT NULL)`;
        yield* sql`CREATE TRIGGER check_owner BEFORE INSERT ON changes
        WHEN NEW.owner IS NOT canopy_current_setting('canopy.test.owner')
        BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END`;
        const denied = sql`INSERT INTO changes VALUES ('alice', 'denied')`;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const entered = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();

            const authorized = yield* Effect.forkChild(
              withSqliteContext(
                sql,
                "canopy.test.owner",
                "alice",
                Effect.gen(function* () {
                  yield* sql`INSERT INTO changes VALUES ('alice', 'allowed')`;
                  yield* Deferred.succeed(entered, undefined);
                  yield* Deferred.await(release);
                }),
              ),
            );

            yield* Deferred.await(entered);
            const sibling = yield* Effect.forkChild(Effect.flip(denied), immediate);
            yield* Deferred.succeed(release, undefined);
            expect((yield* Fiber.join(sibling)).reason._tag).toBe("ConstraintError");
            yield* Fiber.join(authorized);
          }),
        );
        expect((yield* Effect.flip(sql.withTransaction(denied))).reason._tag).toBe("ConstraintError");
        expect(yield* sql`SELECT owner,note FROM changes`.values).toEqual([["alice", "allowed"]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("afterCommit can start a fresh transaction while nested trigger settings stay scoped to their client", async () => {
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE edits(owner TEXT)`;
        const owner = sql`SELECT canopy_current_setting('canopy.test.owner')`.values;
        yield* withSqliteContext(
          sql,
          "canopy.test.owner",
          "alice",
          Effect.gen(function* () {
            expect(yield* owner).toEqual([["alice"]]);
            yield* withSqliteContext(
              sql,
              "canopy.test.owner",
              "bob",
              Effect.gen(function* () {
                expect(yield* owner).toEqual([["bob"]]);

                const otherOwner = yield* SqlClient.SqlClient.use((other) =>
                  other.withTransaction(other`SELECT canopy_current_setting('canopy.test.owner')`.values),
                ).pipe(Effect.provide(sqliteLayer(":memory:")));

                expect(otherOwner).toEqual([[null]]);
                yield* sql.afterCommit(
                  sql
                    .withTransaction(sql`INSERT INTO edits SELECT canopy_current_setting('canopy.test.owner')`)
                    .pipe(Effect.asVoid, Effect.orDie),
                );
              }),
            );
            expect(yield* owner).toEqual([["alice"]]);
          }),
        );
        expect(yield* sql`SELECT owner FROM edits`.values).toEqual([[null]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(":memory:"))),
  );
});

test("WAL readers see committed rows while a transaction owns its writes and trigger settings", async () => {
  const file = join(directory, "snapshots.sqlite");
  const runtime = ManagedRuntime.make(sqliteLayer(file, { reentrancyTimeoutMs: 50 }));
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id INTEGER)`);
    await runtime.runPromise(sql`INSERT INTO edits VALUES (1)`);
    const select = sql`SELECT id, canopy_lower('ABC') AS text, canopy_current_setting('owner') AS owner FROM edits ORDER BY id`;

    const writer = runtime.runPromise(
      withSqliteContext(
        sql,
        "owner",
        "alice",
        Effect.gen(function* () {
          yield* sql`INSERT INTO edits VALUES (2)`;
          expect(yield* select.values).toEqual([
            [1, "abc", "alice"],
            [2, "abc", "alice"],
          ]);
          yield* Effect.promise(async () => {
            await expect(runtime.runPromise(select)).rejects.toThrow("Cannot reacquire the SQLite connection");
            expect(await detachSqliteLease(() => runtime.runPromise(select.values))).toEqual([[1, "abc", null]]);
            entered.resolve();
            await finish.promise;
          });
        }),
      ),
    );

    try {
      await Promise.race([entered.promise, writer]);
      const row = { id: 1, text: "abc", owner: null };
      expect(
        await Promise.all([
          runtime.runPromise(select),
          runtime.runPromise(select.raw),
          runtime.runPromise(Stream.runCollect(select.stream)),
        ]),
      ).toEqual([[row], [row], [row]]);
    } finally {
      finish.resolve();
      await writer;
    }

    expect(await runtime.runPromise(select.values)).toEqual([
      [1, "abc", null],
      [2, "abc", null],
    ]);
  } finally {
    await runtime.dispose();
  }

  // With the final reader closed first, closing the writer checkpoints and removes the WAL.
  expect(existsSync(file + "-wal")).toBe(false);
  {
    using reopened = new Database(file, { readwrite: true });
    expect(reopened.query("PRAGMA wal_checkpoint(TRUNCATE)").values()).toEqual([[0, 0, 0]]);
    reopened.run("VACUUM");
    expect(reopened.query("SELECT id FROM edits ORDER BY id").values()).toEqual([[1], [2]]);
  }

  unlinkSync(file);
});

test("occupied read streams queue excess readers while the SQLite writer commits", async () => {
  const entered = Promise.withResolvers<void>();
  const queued = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let streams = 0;
  let waiters = 0;

  const runtime = ManagedRuntime.make(
    sqliteLayer(join(directory, "read-queue.sqlite"), {
      readConnections: 2,
      observe: {
        transaction: (work) => work,
        reserve: (acquire) => acquire,
        borrow: (borrow, pool) => (work) =>
          Effect.suspend(() => {
            if (pool === "reader" && ++waiters === 4) queued.resolve();

            return borrow(work);
          }),
      },
    }),
  );

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await runtime.runPromise(sql`CREATE TABLE edits(id INTEGER PRIMARY KEY)`);
    await runtime.runPromise(
      sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<65) INSERT INTO edits SELECT i FROM n`,
    );

    const stream = sql<{ id: number }>`SELECT id FROM edits ORDER BY id`.stream.pipe(
      Stream.tap((row) =>
        row.id === 1
          ? Effect.promise(() => {
              if (++streams === 2) entered.resolve();

              return finish.promise;
            })
          : Effect.void,
      ),
      Stream.runCollect,
    );

    const running = Promise.all([runtime.runPromise(stream), runtime.runPromise(stream)]);

    try {
      await Promise.race([entered.promise, running]);
      let completed = 0;

      const reads = Promise.all(
        Array.from({ length: 4 }, () =>
          runtime.runPromise(sql`SELECT count(*) FROM edits`.values).then((rows) => {
            completed++;

            return rows;
          }),
        ),
      );

      try {
        await Promise.race([queued.promise, reads]);
        await runtime.runPromise(sql`INSERT INTO edits VALUES (66)`);
        expect(completed).toBe(0);
      } finally {
        finish.resolve();
      }

      expect(await reads).toEqual(Array.from({ length: 4 }, () => [[66]]));
    } finally {
      finish.resolve();
      expect((await running).map((rows) => rows.length)).toEqual([65, 65]);
    }
  } finally {
    finish.resolve();
    await runtime.dispose();
  }
});

test("standalone mutations, session operations and ambiguous SELECTs queue on the WAL writer", async () => {
  const statements = [
    "INSERT INTO edits VALUES (2) RETURNING id",
    "UPDATE edits SET id=3 WHERE id=1",
    "DELETE FROM edits WHERE id=1",
    "CREATE TABLE another(id)",
    "PRAGMA user_version=1",
    "SELECT 1; SELECT 2",
    "SELECT last_insert_rowid()",
  ];

  const borrowed: string[] = [];

  const layer = sqliteLayer(join(directory, "writer-queue.sqlite"), {
    observe: {
      transaction: (work) => work,
      reserve: (acquire) => acquire,
      borrow: (borrow, pool) => (work) =>
        Effect.suspend(() => {
          borrowed.push(pool);

          return borrow(work);
        }),
    },
  });

  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE edits(id)`;
        const entered = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();

        const owner = yield* Effect.forkChild(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO edits VALUES (1)`;
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(finish);
            }),
          ),
        );

        yield* Deferred.await(entered);
        borrowed.length = 0;
        const queued = yield* Effect.forEach(statements, (text) => Effect.forkChild(sql.unsafe(text), immediate));
        expect(borrowed).toEqual(statements.map(() => "writer"));
        expect(queued.every((fiber) => !fiber.pollUnsafe())).toBe(true);
        yield* Deferred.succeed(finish, undefined);
        yield* Fiber.join(owner);
        yield* Effect.forEach(queued, Fiber.join);
        expect(yield* sql`PRAGMA user_version`.values).toEqual([[1]]);
        expect(yield* sql`SELECT id FROM edits WHERE id=2`.values).toEqual([[2]]);
      }),
    ).pipe(Effect.provide(layer)),
  );
});

test("writer-local views and temporary objects preserve session semantics", async () => {
  const file = join(directory, "local-views.sqlite");
  {
    using db = new Database(file, { create: true });
    db.run("CREATE VIEW last_edit AS SELECT last_insert_rowid() id");
  }

  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE edits(id INTEGER PRIMARY KEY)`;
        yield* sql`INSERT INTO edits VALUES (42)`;
        expect(yield* sql`SELECT id FROM last_edit`.values).toEqual([[42]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(file))),
  );
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`CREATE TABLE edits(id)`;
        yield* sql`INSERT INTO edits VALUES (1)`;
        yield* Effect.scoped(
          Effect.flatMap(sql.reserve, (conn) =>
            conn.executeUnprepared("CREATE TEMP TABLE edits AS SELECT 2 AS id", [], undefined),
          ),
        );
        expect(yield* sql`SELECT id FROM edits`.values).toEqual([[2]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(join(directory, "temp-shadow.sqlite")))),
  );
});

test("a stream consumer cannot wait indefinitely on its own last reader", async () => {
  const path = join(directory, "nested-reader.sqlite");
  const runtime = ManagedRuntime.make(sqliteLayer(path, { readConnections: 1, reentrancyTimeoutMs: 50 }));

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    await expect(runtime.runPromise(sql`SELECT 1`.stream.pipe(Stream.runForEach(() => sql`SELECT 2`)))).rejects.toThrow(
      "Cannot reacquire the SQLite connection",
    );
    expect(await runtime.runPromise(sql`SELECT 3`.values)).toEqual([[3]]);
  } finally {
    await runtime.dispose();
  }
});
