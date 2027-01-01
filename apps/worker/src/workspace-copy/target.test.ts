import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { WorkspaceCopyChunkSchema, WorkspaceCopyEntrySchema, WorkspaceCopyPrepareSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyGitConfig, copyGitMetadata } from "./git-metadata.ts";
import { CopyTargets } from "./target.ts";

const temporary = tempDirs();
const data = Buffer.from("staged contents\n");

/** The smallest selection a target accepts (a checkout needs Git metadata) plus `files`, all of `data` size. */
function selection(files: readonly string[]) {
  const entries = [
    create(WorkspaceCopyEntrySchema, { path: ".git", directory: true, mode: 0o755 }),
    create(WorkspaceCopyEntrySchema, { path: ".git/HEAD", mode: 0o644 }),
    create(WorkspaceCopyEntrySchema, { path: ".git/config", mode: 0o644 }),
    create(WorkspaceCopyEntrySchema, { path: "src", directory: true, mode: 0o755 }),
    ...files.map((path) => create(WorkspaceCopyEntrySchema, { path, size: BigInt(data.length), mode: 0o644 })),
  ];

  return { entries, bytes: BigInt(data.length * files.length) };
}

/** A transfer that reserved `<parent>/copy` and staged one file in its private directory. */
async function staged() {
  const dir = temporary("canopy-copy-target-");
  const dataDir = join(dir, "data");
  const parent = join(dir, "parent");
  mkdirSync(parent);
  const targets = new CopyTargets(dataDir);
  const token = randomUUID();

  await targets.prepare(
    create(WorkspaceCopyPrepareSchema, { token, parentPath: parent, name: "copy", ...selection(["src/a.txt"]) }),
  );
  await targets.write(
    create(WorkspaceCopyChunkSchema, {
      token,
      path: "src/a.txt",
      data,
      last: true,
      sha256: createHash("sha256").update(data).digest("hex"),
    }),
  );
  const stages = readdirSync(parent).filter((name) => name.startsWith(".canopy-copy-"));
  expect(stages).toHaveLength(1);
  const stage = join(parent, stages[0] ?? "");
  expect(readFileSync(join(stage, "src", "a.txt"))).toEqual(data);
  const receipt = join(dataDir, "workspace-copies", token);

  /** The worker restarts after the transfer was abandoned for longer than it waits for a resume. */
  async function restartExpired() {
    await targets.close();
    writeFileSync(receipt, JSON.stringify({ ...JSON.parse(readFileSync(receipt, "utf8")), updated: 1 }));
    const restarted = new CopyTargets(dataDir);
    await restarted.ready;

    return restarted;
  }

  return { targets, token, parent, target: join(parent, "copy"), stage, receipt, restartExpired };
}

test("cancel removes the staged files but keeps files added to the reserved directory", async () => {
  const s = await staged();
  writeFileSync(join(s.target, "notes.txt"), "mine");

  await s.targets.cancel(s.token);

  expect(readFileSync(join(s.target, "notes.txt"), "utf8")).toBe("mine");
  expect(existsSync(s.stage)).toBe(false);
  expect(existsSync(s.receipt)).toBe(false);
});

test("recovery of an expired transfer keeps files added to the reserved directory and forgets it", async () => {
  const s = await staged();
  mkdirSync(join(s.target, "work"));
  writeFileSync(join(s.target, "work", "draft.md"), "mine");

  const restarted = await s.restartExpired();

  expect(readFileSync(join(s.target, "work", "draft.md"), "utf8")).toBe("mine");
  expect(existsSync(s.stage)).toBe(false);
  expect(existsSync(s.receipt)).toBe(false);
  // The kept directory does not block later transfers.
  await restarted.prepare(
    create(WorkspaceCopyPrepareSchema, { token: randomUUID(), parentPath: s.parent, name: "next", ...selection([]) }),
  );
  expect(existsSync(join(s.parent, "next"))).toBe(true);
});

test("cancel and expired recovery still remove an empty reservation and the whole staging directory", async () => {
  const cancelled = await staged();

  await cancelled.targets.cancel(cancelled.token);

  expect(existsSync(cancelled.target)).toBe(false);
  expect(existsSync(cancelled.stage)).toBe(false);
  expect(existsSync(cancelled.receipt)).toBe(false);

  const expired = await staged();

  await expired.restartExpired();

  expect(existsSync(expired.target)).toBe(false);
  expect(existsSync(expired.stage)).toBe(false);
  expect(existsSync(expired.receipt)).toBe(false);
});

test("a copy keeps history and checkout state but not local Git policy", () => {
  for (const path of [
    ".git",
    ".git/HEAD",
    ".git/index",
    ".git/packed-refs",
    ".git/refs/heads/main",
    ".git/logs/HEAD",
    ".git/info/exclude",
    `.git/objects/${"ab"}`,
    `.git/objects/ab/${"c".repeat(38)}`,
    `.git/objects/pack/pack-${"1".repeat(40)}.pack`,
  ])
    expect(copyGitMetadata(path)).toBe(true);

  for (const path of [
    ".git/hooks/pre-commit",
    ".git/config.worktree",
    ".git/objects/info/alternates",
    ".git/info/attributes",
    ".git/modules/x/config",
  ])
    expect(copyGitMetadata(path)).toBe(false);
});

test("the portable config keeps remotes and line endings and drops executable policy", async () => {
  const dir = temporary("canopy-copy-config-");
  const config = join(dir, "config");
  writeFileSync(
    config,
    [
      "[core]",
      "\tautocrlf = input",
      "\tfsmonitor = /tmp/monitor",
      "\thooksPath = /tmp/hooks",
      "[alias]",
      "\tst = !echo hi",
      '[filter "lfs"]',
      "\tclean = tool clean",
      '[remote "origin"]',
      "\turl = https://example.com/org/repo.git",
      "\tfetch = +refs/heads/*:refs/remotes/origin/*",
      '[remote "leaky"]',
      "\turl = https://user:secret@example.com/org/repo.git",
      '[branch "main"]',
      "\tremote = origin",
      "\tmerge = refs/heads/main",
      "",
    ].join("\n"),
  );

  const portable = join(dir, "portable");
  const text = (await copyGitConfig(config, dir)).toString();
  writeFileSync(portable, text);
  const value = (key: string) => execFileSync("git", ["config", "--file", portable, "--get", key]).toString().trim();

  expect(value("core.autocrlf")).toBe("input");
  expect(value("remote.origin.url")).toBe("https://example.com/org/repo.git");
  expect(value("remote.origin.fetch")).toBe("+refs/heads/*:refs/remotes/origin/*");
  expect(value("branch.main.merge")).toBe("refs/heads/main");
  expect(text).not.toMatch(/fsmonitor|hooksPath|alias|filter|clean|secret|leaky/);
});
