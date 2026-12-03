import { claudeSessionHome, bindClaudeNativeHome } from "../providers/claude/session-state.ts";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { Effect, Schema } from "effect";
import { Journal, type StorageCleanupGrant } from "./journal.ts";

const dir = tempDir("canopy-storage-journal-");
let sequence = 0;
const fresh = () => join(dir, `journal-${++sequence}.db`);

const grant: StorageCleanupGrant = {
  threadId: "11111111-1111-4111-8111-111111111111",
  provider: 1,
  providerProfileId: "native",
  providerThreadIds: ["session-1"],
  homePath: "/worker-data/codex-home",
};

const withJournal = <A, E>(path: string, use: (journal: Journal["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal;

      return yield* use(journal);
    }).pipe(Effect.provide(Journal.layer(path))),
  );

describe("durable storage cleanup grants", () => {
  test("grants for two profiles of one thread retain separate homes and completion receipts", async () => {
    const path = fresh();

    const other = {
      ...grant,
      providerThreadIds: ["session-2"],
      providerProfileId: "second",
      homePath: "/worker-data/second",
    };

    await withJournal(path, (journal) =>
      Effect.gen(function* () {
        yield* bindClaudeNativeHome(journal, grant.threadId, "session-1", grant.homePath);
        yield* bindClaudeNativeHome(journal, grant.threadId, "session-2", other.homePath);
        yield* journal.grantStorageCleanup(grant);
        yield* journal.grantStorageCleanup(other);
        yield* journal.completeStorageCleanup(grant, true);
      }),
    );
    await withJournal(path, (journal) =>
      Effect.gen(function* () {
        expect(yield* journal.pendingStorageCleanup()).toEqual([other]);
        expect(yield* claudeSessionHome(journal, grant.threadId, "session-1")).toBeUndefined();
        expect(yield* claudeSessionHome(journal, grant.threadId, "session-2")).toBe(other.homePath);
        expect(
          yield* journal.pinnedCleanupHome(grant.threadId, grant.provider, grant.providerProfileId, "session-1"),
        ).toBe(grant.homePath);
      }),
    );
  });
  test("a completed purge removes the thread's adapter fields across profiles and preserves other scopes", async () => {
    const path = fresh();

    const key = {
      provider: "adapter",
      key: "session",
      scope: ["profileId", "threadId"] as const,
      codec: Schema.String,
    };

    const global = { ...key, key: "profile", scope: ["profileId"] as const };
    // A row written before provider_state tracked ownership acquires it on the next bind.
    const db = new Database(path);

    try {
      db.exec(`CREATE TABLE provider_state (provider TEXT NOT NULL, key TEXT NOT NULL, scope TEXT NOT NULL, value ANY NOT NULL,
        PRIMARY KEY(provider,key,scope)) STRICT, WITHOUT ROWID`);
      db.query("INSERT INTO provider_state VALUES (?,?,?,?)").run(
        "adapter",
        "session",
        JSON.stringify(["first", grant.threadId]),
        "existing",
      );
    } finally {
      db.close();
    }

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.providerState.bind(key, ["first", grant.threadId], "replacement")).toBe("existing");
        yield* j.providerState.set(key, ["second", grant.threadId], "second");
        yield* j.providerState.set(key, ["first", "other-thread"], "other");
        yield* j.providerState.set(global, [grant.threadId], "profile");
        yield* j.grantStorageCleanup(grant);
        yield* j.completeStorageCleanup({ ...grant, homePath: "stale" });
        expect(yield* j.providerState.get(key, ["first", grant.threadId])).toBe("existing");
        yield* j.completeStorageCleanup(grant);
      }),
    );
    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.providerState.get(key, ["first", grant.threadId])).toBeUndefined();
        expect(yield* j.providerState.get(key, ["second", grant.threadId])).toBeUndefined();
        expect(yield* j.providerState.get(key, ["first", "other-thread"])).toBe("other");
        expect(yield* j.providerState.get(global, [grant.threadId])).toBe("profile");
      }),
    );
  });

  test("preserves the exact home across restart and leaves a completed tombstone", async () => {
    const path = fresh();
    await withJournal(path, (journal) => journal.grantStorageCleanup(grant));
    await withJournal(path, (journal) =>
      Effect.gen(function* () {
        expect(yield* journal.pendingStorageCleanup()).toEqual([grant]);
        expect(yield* journal.hasStorageCleanup(grant.threadId)).toBe(true);
        yield* journal.completeStorageCleanup(grant);
      }),
    );
    await withJournal(path, (journal) =>
      Effect.gen(function* () {
        expect(yield* journal.pendingStorageCleanup()).toEqual([]);
        expect(yield* journal.hasStorageCleanup(grant.threadId)).toBe(true);
      }),
    );
  });
});
