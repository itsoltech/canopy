import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDirs } from "@canopy/testing";

const makeTemp = tempDirs();

function repository() {
  const cwd = makeTemp("canopy-affected-");
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

  const write = (path: string, text = "") => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };

  git("init", "-q");
  git("config", "user.name", "CI fixture");
  git("config", "user.email", "ci@example.invalid");
  git("config", "core.hooksPath", ".git/no-hooks");
  git("config", "commit.gpgSign", "false");

  function commit() {
    git("add", ".");
    git("commit", "-qm", "change inputs");

    return git("rev-parse", "HEAD");
  }

  function run(script: string, args: string[], env = {}) {
    return execFileSync(process.execPath, [join(import.meta.dir, script), ...args], {
      cwd,
      env: { ...process.env, ...env },
      encoding: "utf8",
      stdio: "pipe",
    });
  }

  function scope(base: string, head: string, event = "pull_request") {
    const output = join(cwd, ".git", "output");
    writeFileSync(output, "");
    run("select-checks.ts", [], { BASE: base, HEAD: head, GITHUB_OUTPUT: output, GITHUB_EVENT_NAME: event });

    return readFileSync(output, "utf8").trim().split("\n");
  }

  return { cwd, git, write, commit, run, scope };
}

test("a PR follows a web limit through an alias and a re-export across workspaces, including filesystem checks once", () => {
  const { write, commit, git, run, scope } = repository();
  const limit = "apps/web/src/lib/shared/limit.ts";
  write("apps/web/package.json", JSON.stringify({ imports: { "#lib/*": "./src/lib/*" } }));
  write(limit, "export const bytes = 64;");
  write("apps/web/src/lib/features/files.ts", 'export { bytes } from "#lib/shared/limit.ts";');
  write("tests/integration/download.test.ts", 'import { bytes } from "../../apps/web/src/lib/features/files.ts";');
  write("apps/web/test/other.test.ts");
  write("tools/direct-inference.test.ts");
  write("tests/integration/web-secrets.test.ts");
  const ancestor = commit();
  write("packages/domain/src/base-only.ts");
  const base = commit();
  git("checkout", "-q", "--detach", ancestor);
  write(limit, "export const bytes = 100;");
  const head = commit();

  expect(scope(base, head)).toEqual([`base=${base}`, "scope=clients", "web=true", "desktop=false"]);
  const selected = run("test-affected.ts", ["--ci", "--list"], { BASE: base, HEAD: head });
  expect(selected.trim().split("\n")).toEqual([
    "Affected tests: 3",
    "tests/integration/download.test.ts",
    "tests/integration/web-secrets.test.ts",
    "tools/direct-inference.test.ts",
  ]);

  write("apps/web/test/new.test.ts", 'import { bytes } from "#lib/shared/limit.ts";');
  expect(run("test-affected.ts", ["--list", base]).trim().split("\n")).toEqual([
    "Affected tests: 4",
    "apps/web/test/new.test.ts",
    ...selected.trim().split("\n").slice(1),
  ]);
});

test("moving code into a client directory still requires the full CI gate", () => {
  const { git, write, commit, scope } = repository();
  write("apps/web/src/lib/features/before.ts", "export const limit = 1;");
  const base = commit();
  git("mv", "apps/web/src/lib/features/before.ts", "apps/web/src/lib/features/after.ts");

  expect(scope(base, commit())).toContain("scope=full");
});

test("Push CI includes changes from intervening failures since this branch's last verified green ancestor", () => {
  const { cwd, git, write, commit, scope, run } = repository();
  write("apps/web/test/first.test.ts", "export const version = 1;");
  const first = commit();
  write("apps/web/test/already-tested.test.ts");
  const green = commit();
  write("apps/web/test/discarded.test.ts");
  const discarded = commit();
  git("checkout", "-q", "--detach", green);
  write("apps/web/test/first.test.ts", "export const version = 2;");
  const failed = commit();
  write("apps/web/test/last.test.ts");
  const head = commit();

  const successful = {
    event: "push",
    path: ".github/workflows/push-ci.yml",
    head_branch: "next",
    head_repository: { full_name: "fixture/canopy" },
    status: "completed",
    conclusion: "success",
  };

  const candidate = (id: number, head_sha: string) => ({ ...successful, id, run_number: id, head_sha });

  const runs = [
    candidate(11, head),
    { ...candidate(10, failed), head_branch: "dev" },
    { ...candidate(9, failed), head_repository: { full_name: "other/canopy" } },
    { ...candidate(8, failed), conclusion: "failure" },
    candidate(7, discarded),
    candidate(6, failed),
    candidate(5, green),
    candidate(4, first),
  ];

  write(".git/runs", JSON.stringify({ workflow_runs: runs }));
  const aggregate = { name: "checks / Typecheck, tests, builds", status: "completed" };
  write(".git/jobs-6", JSON.stringify({ jobs: [{ ...aggregate, conclusion: "skipped" }] }));
  write(".git/jobs-5", JSON.stringify({ jobs: [{ ...aggregate, conclusion: "success" }] }));
  writeFileSync(
    join(cwd, ".git/gh"),
    `#!/usr/bin/env bash
set -eu
api="repos/fixture/canopy/actions"
case "$*" in
  "api $api/workflows/push-ci.yml/runs?event=push&branch=next&status=success&per_page=100&page=1") cat .git/runs ;;
  "api --paginate $api/runs/6/jobs?filter=latest&per_page=100") cat .git/jobs-6 ;;
  "api --paginate $api/runs/5/jobs?filter=latest&per_page=100") cat .git/jobs-5 ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );

  const base = execFileSync("bash", [join(import.meta.dir, "../.github/scripts/verify-push-ci.sh"), "--find-base"], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: {
      ...process.env,
      PATH: join(cwd, ".git") + ":" + process.env["PATH"],
      GITHUB_REPOSITORY: "fixture/canopy",
      GITHUB_RUN_NUMBER: "11",
      EXPECTED_SHA: head,
      RELEASE_BRANCH: "next",
    },
  }).trim();

  expect(base).toBe(green);
  expect(scope(base, head, "push")).toContain("scope=clients");
  const selected = run("test-affected.ts", ["--ci", "--list"], { BASE: base, HEAD: head, GITHUB_EVENT_NAME: "push" });
  expect(selected.trim().split("\n")).toEqual([
    "Affected tests: 2",
    "apps/web/test/first.test.ts",
    "apps/web/test/last.test.ts",
  ]);
});

test("only a verified empty push diff can skip tests when the tree is unchanged", () => {
  const { git, write, commit, scope } = repository();
  write("apps/web/test/before.test.ts");
  const base = commit();
  git("commit", "--allow-empty", "-qm", "same tree");
  const head = git("rev-parse", "HEAD");

  expect(scope("", head, "push")).toContain("scope=full");
  expect(scope(base, head, "push")).toContain("scope=docs");
  expect(scope(base, head)).toContain("scope=full");
});

test("excluded live tests touched in a client PR are skipped without failing affected-test lookup", () => {
  const { write, commit, run, scope } = repository();
  write("apps/desktop/test/migration-desktop.live.test.ts", "export const v = 1;");
  write("apps/web/test/normal.test.ts", "export const ok = true;");
  const base = commit();
  write("apps/desktop/test/migration-desktop.live.test.ts", "export const v = 2;");
  const liveOnly = commit();

  expect(scope(base, liveOnly)).toEqual([`base=${base}`, "scope=clients", "web=false", "desktop=true"]);
  expect(run("test-affected.ts", ["--ci", "--list"], { BASE: base, HEAD: liveOnly }).trim().split("\n")).toEqual([
    "Affected tests: 0",
  ]);

  write("apps/web/test/normal.test.ts", "export const ok = false;");
  const withNormal = commit();
  expect(run("test-affected.ts", ["--ci", "--list"], { BASE: base, HEAD: withNormal }).trim().split("\n")).toEqual([
    "Affected tests: 1",
    "apps/web/test/normal.test.ts",
  ]);
});
