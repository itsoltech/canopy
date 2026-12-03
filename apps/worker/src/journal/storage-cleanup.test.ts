import { claudeSessionHome, bindClaudeNativeHome } from "../providers/claude/session-state.ts";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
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
