/**
 * Git worktree folder allocation, origin config caching, and read-policy hook/filter isolation.
 * Real git, temporary repositories.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processGovernor } from "@canopy/process-governor";
import { tempDir, tempDirs } from "@canopy/testing";
import { freshGit, git, GitError } from "./git.ts";
import { workspaceOrigin } from "./origin.ts";
import { freeFolder } from "./worktrees.ts";

const temporary = tempDirs();

function sh(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", "-c", "user.name=T", "-c", "user.email=t@x", ...args], { cwd });

  if (result.exitCode !== 0) throw new Error(result.stderr.toString());

  return result.stdout.toString().trim();
}

describe("worktree folders", () => {
  const dir = tempDir("canopy-worktree-folders-");
  const repo = join(dir, "repo");
  const parent = join(dir, "root", "repo");
  mkdirSync(parent, { recursive: true });
  sh(dir, "init", "-q", "-b", "main", repo);
  sh(repo, "commit", "-q", "--allow-empty", "-m", "start");

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a taken folder, a registered worktree with its folder gone and a git record name are skipped", async () => {
    writeFileSync(join(parent, "taken1"), "not a worktree");
    sh(repo, "worktree", "add", "-q", "-b", "gone", join(parent, "gone22"));
    rmSync(join(parent, "gone22"), { recursive: true });
    mkdirSync(join(repo, ".git", "worktrees", "admin3"), { recursive: true });
    const draws = ["taken1", "gone22", "admin3", "free44"];

    expect(await freeFolder(repo, parent, () => draws.shift()!)).toBe(join(parent, "free44"));
    expect(draws).toEqual([]);
  });

  test("when every draw is taken, creation stops with a clear error", async () => {
    writeFileSync(join(parent, "taken2"), "not a worktree");

    const code = await freeFolder(repo, parent, () => "taken2").then(
      () => "",
      (error: Error) => (error instanceof GitError ? error.code : error.message),
    );

    expect(code).toBe("PATH_EXISTS");
  });
});

test("origin reads coalesce, detect atomic config changes and share a linked worktree's common config", async () => {
  const dir = temporary("canopy-origin-cache-");
  const repo = join(dir, "repo");
  const linked = join(dir, "linked");

  const runGit = (...args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], { cwd: dir });

    if (result.exitCode) throw new Error(result.stderr.toString());
  };

  runGit("init", "-q", repo);
  runGit("-C", repo, "config", "remote.origin.url", "https://example.com/first/repo.git");
  runGit(
    "-C",
    repo,
    "-c",
    "user.name=T",
    "-c",
    "user.email=t@example.com",
    "commit",
    "--allow-empty",
    "-qm",
    "initial",
  );
  runGit("-C", repo, "worktree", "add", "-qb", "linked", linked);
  const started = processGovernor.snapshot().started;
  const values = await Promise.all(Array.from({ length: 100 }, () => workspaceOrigin(repo)));
  expect(values.every((value) => value.workspaceOrigin === "example.com/first/repo")).toBe(true);
  expect(processGovernor.snapshot().started - started).toBe(1);
  writeFileSync(join(repo, ".git", "unrelated.lock"), "index activity");
  await workspaceOrigin(repo);
  expect(processGovernor.snapshot().started - started).toBe(1);
  expect((await workspaceOrigin(linked)).workspaceOrigin).toBe("example.com/first/repo");

  runGit("-C", repo, "config", "remote.origin.url", "https://example.com/second/repo.git");
  expect((await workspaceOrigin(repo)).workspaceOrigin).toBe("example.com/second/repo");
  expect((await workspaceOrigin(linked)).workspaceOrigin).toBe("example.com/second/repo");
  const replacement = join(repo, ".git", "config.replacement");
  writeFileSync(replacement, '[remote "origin"]\nurl = https://user:secret@example.com/unsafe/repo.git\n');
  renameSync(replacement, join(repo, ".git", "config"));
  expect(await workspaceOrigin(repo, true)).toEqual({
    workspaceOrigin: "example.com/unsafe/repo",
    workspaceCloneUrl: "",
  });
  runGit("-C", repo, "config", "remote.origin.url", "https://example.com/safe/repo.git");
  expect((await workspaceOrigin(repo)).workspaceCloneUrl).toBe("");
  expect((await workspaceOrigin(repo, true)).workspaceCloneUrl).toBe("https://example.com/safe/repo.git");
  runGit("-C", repo, "config", "--unset", "remote.origin.url");
  expect(await workspaceOrigin(repo, true)).toEqual({ workspaceOrigin: "", workspaceCloneUrl: "" });
});

test("status and diff report normal changes without running repository hooks or filters", async () => {
  const dir = temporary("canopy-git-read-policy-");
  const marker = join(dir, "marker");
  const run = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();
  run(dir, ["init", "-q"]);
  run(dir, ["config", "user.email", "t@example.com"]);
  run(dir, ["config", "user.name", "t"]);
  writeFileSync(join(dir, "a.txt"), "one\n");
  run(dir, ["add", "a.txt"]);
  run(dir, ["commit", "-q", "-m", "first"]);

  // Repository-local policy that would run a command if a read honored it.
  const command = `touch ${JSON.stringify(marker.replaceAll("\\", "/"))}`;
  run(dir, ["config", "core.fsmonitor", command]);
  run(dir, ["config", "filter.probe.clean", command]);
  writeFileSync(join(dir, ".gitattributes"), "*.txt filter=probe\n");
  mkdirSync(join(dir, ".git", "hooks"), { recursive: true });
  writeFileSync(join(dir, "a.txt"), "two\n");
  writeFileSync(join(dir, "new.txt"), "fresh\n");

  const status = await git(dir, ["status", "--porcelain=v1"]);
  const diff = await git(dir, ["diff", "--stat"]);
  const history = await git(dir, ["log", "--oneline"]);

  expect([status.ok, diff.ok, history.ok]).toEqual([true, true, true]);
  expect(status.stdout).toContain("a.txt");
  expect(status.stdout).toContain("new.txt");
  expect(diff.stdout).toContain("a.txt");
  expect(history.stdout).toContain("first");
  expect(existsSync(marker)).toBe(false);

  // A fresh scan must discover even a required driver configured after the previous status.
  run(dir, ["config", "filter.updated.required", "true"]);
  writeFileSync(join(dir, ".gitattributes"), "*.txt filter=updated\n");
  const refreshed = await freshGit(() => git(dir, ["status", "--porcelain=v1"]));
  expect(refreshed.ok).toBe(true);
  expect(refreshed.stdout).toContain("a.txt");
});
