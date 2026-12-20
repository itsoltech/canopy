import { expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { Effect } from "effect";
import { Provider, TurnOutcome } from "@canopy/contracts";
import { Journal } from "../journal/index.ts";
import { inspectScratch } from "./scratch-storage.ts";
import { ensureScratchDirectory } from "./scratch.ts";

const makeTemp = tempDirs();

test("scratch directories are created privately and retained on repeated creation", async () => {
  const root = makeTemp("canopy-scratch-worker-");
  const cwd = join(root, "scratch", Bun.randomUUIDv7(), Bun.randomUUIDv7());
  ensureScratchDirectory(cwd, join(root, "scratch"));
  await Bun.write(join(cwd, "keep.txt"), "kept");
  ensureScratchDirectory(cwd, join(root, "scratch"));
  expect(await Bun.file(join(cwd, "keep.txt")).text()).toBe("kept");

  if (process.platform !== "win32") expect(statSync(cwd).mode & 0o777).toBe(0o700);
});

test("managed scratch creation refuses traversal and symlinks before writing there; an existing cwd under a previous data dir stays valid", () => {
  const root = makeTemp("canopy-scratch-safe-");
  const outside = makeTemp("canopy-scratch-outside-");
  const suffix = join("scratch", Bun.randomUUIDv7(), Bun.randomUUIDv7());
  expect(() => ensureScratchDirectory(join(outside, suffix), join(root, "scratch"))).toThrow();
  expect(existsSync(join(outside, "scratch"))).toBe(false);
  expect(() => ensureScratchDirectory(join(root, "scratch", "..", "escape"), join(root, "scratch"))).toThrow(
    "invalid scratch",
  );
  symlinkSync(outside, join(root, "scratch"), "dir");
  expect(() => ensureScratchDirectory(join(root, suffix), join(root, "scratch"))).toThrow("real directories");
  expect(existsSync(join(outside, suffix.split(/[\\/]/)[1]!))).toBe(false);
  const previous = join(outside, "old-data", "scratch", Bun.randomUUIDv7(), Bun.randomUUIDv7());
  mkdirSync(previous, { recursive: true });
  ensureScratchDirectory(previous, join(root, "scratch"));
  expect(statSync(previous).isDirectory()).toBe(true);
});

test("local scratch review distinguishes durable thread evidence without treating a purge as permission", async () => {
  const root = realpathSync(makeTemp("canopy-scratch-review-"));
  const ownerId = Bun.randomUUIDv7();
  const active = Bun.randomUUIDv7();
  const recorded = Bun.randomUUIDv7();
  const purged = Bun.randomUUIDv7();
  const unknown = Bun.randomUUIDv7();
  const scratch = join(root, "scratch");
  const file = (id: string) => join(scratch, ownerId, id, "only-copy");

  for (const id of [active, recorded, purged, unknown]) {
    ensureScratchDirectory(join(scratch, ownerId, id), scratch);
    await Bun.write(file(id), "work");
  }

  expect((await inspectScratch(root)).folders.map((row) => row.originalThread)).toEqual(Array(4).fill("unavailable"));
  expect(existsSync(join(root, "journal.db"))).toBe(false);

  await Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal;
      yield* journal.append(active, { turnId: Bun.randomUUIDv7(), body: { case: "turnStarted", value: {} } });
      const turnId = Bun.randomUUIDv7();
      yield* journal.append(recorded, { turnId, body: { case: "turnStarted", value: {} } });

      const end = yield* journal.append(recorded, {
        turnId,
        body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
      });

      yield* journal.ack(recorded, end.journalSeq);

      const grant = {
        threadId: purged,
        provider: Provider.CODEX,
        providerProfileId: "native",
        providerThreadIds: [],
        homePath: "",
      };

      yield* journal.grantStorageCleanup(grant);
      yield* journal.completeStorageCleanup(grant);
    }).pipe(Effect.provide(Journal.layer(join(root, "journal.db")))),
  );

  const report = await inspectScratch(root);
  expect(report.status).toBe("ready");
  expect(report.folders).toHaveLength(4);

  for (const [threadId, originalThread] of [
    [active, "open_work"],
    [recorded, "recorded"],
    [purged, "purged"],
    [unknown, "unknown"],
  ] as const) {
    expect(report.folders.find((entry) => entry.threadId === threadId)).toMatchObject({
      ownerId,
      originalThread,
      bytes: "4",
    });
    expect(await Bun.file(file(threadId)).text()).toBe("work");
  }
});
