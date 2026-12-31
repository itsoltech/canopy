/** Behavioral dry-runs of the real config against a throwaway local clone; no GitHub or app services. */
import { afterAll, expect, test } from "bun:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dir, "..");
const workerScript = join(import.meta.dir, "fixtures/release-worker.mjs");

interface WorkerRequest {
  readonly id: number;
  readonly kind: "pinned" | "semantic";
  readonly cwd: string;
  readonly dry: boolean;
  readonly env: Readonly<Record<string, string>>;
}

interface WorkerResponse {
  readonly id: number;
  readonly ok: boolean;
  readonly output: string;
}

interface PendingJob {
  readonly request: WorkerRequest;
  readonly resolve: (output: string) => void;
  readonly reject: (error: Error) => void;
}

class NodeReleaseWorker {
  readonly #child: ChildProcess;
  readonly #stderrChunks: string[] = [];
  #current: PendingJob | undefined;
  #onIdle: (() => void) | undefined;

  constructor() {
    this.#child = spawn("node", [workerScript], {
      cwd: root,
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    this.#child.stderr?.setEncoding("utf8");
    this.#child.stderr?.on("data", (chunk: string) => {
      this.#stderrChunks.push(chunk);
    });
    this.#child.on("message", (message) => {
      // SAFETY: The worker IPC protocol sends WorkerResponse objects back to the test harness.
      const response = message as WorkerResponse;
      const job = this.#current;
      this.#current = undefined;

      if (job) {
        if (response.ok) job.resolve(response.output);
        else job.reject(new Error(response.output));
      }

      const next = this.#onIdle;
      this.#onIdle = undefined;
      next?.();
    });
    this.#child.on("exit", (code) => {
      const job = this.#current;
      this.#current = undefined;

      if (job) job.reject(new Error(`Release worker exited (${code ?? "signal"}): ${this.#stderrChunks.join("")}`));
    });
  }

  run(job: PendingJob, onIdle: () => void) {
    this.#current = job;
    this.#onIdle = onIdle;
    this.#child.send(job.request);
  }

  async close() {
    if (this.#child.exitCode !== null || this.#child.signalCode !== null) return;

    const exited = new Promise<void>((resolveExit) => {
      this.#child.once("exit", () => resolveExit());
    });

    this.#child.send({ kind: "shutdown" });
    await exited;
  }
}

class ReleaseWorkerPool {
  readonly #size: number;
  readonly #workers: NodeReleaseWorker[] = [];
  readonly #idle: NodeReleaseWorker[] = [];
  readonly #queue: PendingJob[] = [];
  #nextId = 1;

  constructor(size: number) {
    this.#size = size;
  }

  run(request: Omit<WorkerRequest, "id">): Promise<string> {
    return new Promise((resolveJob, rejectJob) => {
      this.#queue.push({
        request: { ...request, id: this.#nextId++ },
        resolve: resolveJob,
        reject: rejectJob,
      });
      this.#dispatch();
    });
  }

  #dispatch() {
    while (this.#queue.length > 0) {
      let worker = this.#idle.pop();

      if (!worker && this.#workers.length < this.#size) {
        worker = new NodeReleaseWorker();
        this.#workers.push(worker);
      }

      if (!worker) return;
      const job = this.#queue.shift()!;
      const active = worker;
      active.run(job, () => {
        this.#idle.push(active);
        this.#dispatch();
      });
    }
  }

  async close() {
    await Promise.all(this.#workers.map((worker) => worker.close()));
    this.#workers.length = 0;
    this.#idle.length = 0;
  }
}

const pool = new ReleaseWorkerPool(Math.min(4, Math.max(2, availableParallelism())));
let templateDirectory: string | undefined;

function getTemplateDirectory() {
  if (templateDirectory) return templateDirectory;
  const dir = mkdtempSync(join(tmpdir(), "canopy-release-template-"));

  const remote = join(dir, "origin.git"),
    cwd = join(dir, "checkout");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  execFileSync("git", ["init", "--bare", "--initial-branch=main", remote], { stdio: "pipe" });
  execFileSync("git", ["clone", remote, cwd], { stdio: "pipe" });
  git("remote", "set-url", "origin", pathToFileURL(remote).href);
  git("config", "user.name", "Release fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "core.hooksPath", "/dev/null");
  git("config", "tag.gpgSign", "false");
  git("config", "tag.forceSignAnnotated", "false");
  git("config", "commit.gpgSign", "false");
  mkdirSync(join(cwd, "scripts"));
  copyFileSync(join(root, "release.config.mjs"), join(cwd, "canopy.config.mjs"));
  copyFileSync(join(root, "scripts/release-analyzer.mjs"), join(cwd, "scripts/release-analyzer.mjs"));
  copyFileSync(join(root, "scripts/release-expected-version.mjs"), join(cwd, "scripts/release-expected-version.mjs"));
  copyFileSync(join(root, "scripts/semantic-release.mjs"), join(cwd, "scripts/semantic-release.mjs"));

  for (const file of [
    "release-body.mjs",
    "release-draft.mjs",
    "release-recovery.mjs",
    "release-version-policy.mjs",
    "generate-release-notes.mjs",
  ])
    copyFileSync(join(root, "scripts", file), join(cwd, "scripts", file));
  writeFileSync(
    join(cwd, "pinned-release.mjs"),
    `
import { releasePinned } from "./scripts/semantic-release.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const records = existsSync("releases.json") ? JSON.parse(readFileSync("releases.json", "utf8")) : [];
const draft = existsSync("draft.json") ? JSON.parse(readFileSync("draft.json", "utf8")) : undefined;

await releasePinned({
  dryRun: process.argv.includes("--dry-run"),
  listReleases: () => [
    { tag_name: "v0.1.0", draft: false, prerelease: false },
    ...records,
    ...(draft && !records.some((release) => release.tag_name === draft.tag_name) ? [draft] : []),
  ],
  createDraft: (body) => writeFileSync("draft.json", JSON.stringify(body)),
});
`,
  );
  writeFileSync(
    join(cwd, "release.config.mjs"),
    'import config from "./canopy.config.mjs"; export default { ...config, plugins: config.plugins.filter((plugin) => !(Array.isArray(plugin) && plugin[0] === "@semantic-release/github")) };\n',
  );
  writeFileSync(join(cwd, ".gitignore"), "node_modules/\n");
  symlinkSync(join(root, "node_modules"), join(cwd, "node_modules"), "dir");
  git("add", ".");
  git("commit", "-m", "chore: bootstrap fixture");
  git("tag", "v0.1.0");
  git("branch", "next");
  git("branch", "dev");
  git("push", "origin", "main", "next", "dev", "--tags");
  templateDirectory = dir;

  return dir;
}

afterAll(async () => {
  await pool.close();

  if (templateDirectory) {
    rmSync(templateDirectory, { recursive: true, force: true });
    templateDirectory = undefined;
  }
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "canopy-release-unit-"));
  cpSync(getTemplateDirectory(), dir, { recursive: true, verbatimSymlinks: true });

  const remote = join(dir, "origin.git"),
    cwd = join(dir, "checkout");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  git("remote", "set-url", "origin", pathToFileURL(remote).href);

  const semanticEnv = (expectedVersion = "") => ({
    GITHUB_TOKEN: "",
    GH_TOKEN: "",
    GITHUB_ACTIONS: "",
    GITHUB_REF: "",
    GITHUB_SHA: "",
    CI: "",
    EXPECTED_VERSION: expectedVersion,
  });

  const run = (dry = true, expectedVersion = "") =>
    pool.run({ kind: "semantic", cwd, dry, env: semanticEnv(expectedVersion) });

  async function cliDryRun(expectedVersion = ""): Promise<string> {
    const result = Bun.spawn(["bunx", "--no-install", "semantic-release", "--dry-run", "--no-ci"], {
      cwd,
      env: { ...process.env, ...semanticEnv(expectedVersion) },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, code] = await Promise.all([
      new Response(result.stdout).text(),
      new Response(result.stderr).text(),
      result.exited,
    ]);

    const output = stdout + stderr;

    if (code !== 0) throw new Error(output);

    return output;
  }

  const remoteTags = () =>
    execFileSync("git", ["tag", "--list"], { cwd: remote, encoding: "utf8" }).trim().split("\n").sort();

  const cleanup = () => rmSync(dir, { recursive: true, force: true });

  return {
    git,
    cwd,
    remoteTags,
    dryRun: () => run(),
    cliDryRun,
    release: (dry = true) => run(dry),
    releases: (records: { tag_name: string; draft: boolean; prerelease: boolean }[]) =>
      writeFileSync(join(cwd, "releases.json"), JSON.stringify(records)),
    cleanup,
    [Symbol.dispose]: cleanup,
  };
}

function runPinned(
  cwd: string,
  branch: string,
  sha: string,
  dry = true,
  expectedVersion = "",
  workflowBranch = branch,
  scope = "full",
) {
  return pool.run({
    kind: "pinned",
    cwd,
    dry,
    env: {
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      GITHUB_ACTIONS: "true",
      CI: "true",
      GITHUB_REF: `refs/heads/${workflowBranch}`,
      GITHUB_REF_NAME: workflowBranch,
      RELEASE_BRANCH: branch,
      RELEASE_SCOPE: scope,
      GITHUB_REF_TYPE: "branch",
      GITHUB_SHA: sha,
      EXPECTED_SHA: sha,
      EXPECTED_VERSION: expectedVersion,
    },
  });
}

test.concurrent("Release accepts the event SHA and rejects a checkout that differs from the dispatch", async () => {
  using repo = fixture();
  const expected = repo.git("rev-parse", "HEAD");

  const runCli = async (expectedSha: string) => {
    const child = Bun.spawn(["node", "pinned-release.mjs", "--dry-run", "--no-ci"], {
      cwd: repo.cwd,
      env: {
        ...process.env,
        GH_TOKEN: "",
        GITHUB_TOKEN: "",
        GITHUB_ACTIONS: "",
        CI: "",
        GITHUB_OUTPUT: join(repo.cwd, "release-output"),
        EXPECTED_SHA: expectedSha,
        GITHUB_REF: "refs/heads/main",
        GITHUB_REF_NAME: "main",
        GITHUB_REF_TYPE: "branch",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    return { stdout, stderr, exitCode };
  };

  const current = await runCli(expected);
  expect(current.exitCode, current.stderr).toBe(0);
  expect(current.stdout).not.toContain("Resuming");
  repo.git("commit", "--allow-empty", "-m", "fix: branch moved");
  const newer = repo.git("rev-parse", "HEAD");
  repo.git("push", "origin", "main");
  repo.git("checkout", "--detach", expected);
  const push = await runCli(expected);
  expect(push.exitCode).toBe(0);
  expect(push.stdout).not.toContain("Resuming");
  const dispatch = await runCli(newer);
  expect(dispatch.exitCode).not.toBe(0);
  expect(dispatch.stderr).toContain("Checkout does not match EXPECTED_SHA");
  expect(repo.remoteTags()).toEqual(["v0.1.0"]);
}, 60_000);

test.concurrent("bootstrap branches produce no release, then feat produces stable, beta and nightly 0.2.0", async () => {
  using repo = fixture();

  for (const [branch, version] of [
    ["main", "0.2.0"],
    ["next", "0.2.0-beta.1"],
    ["dev", "0.2.0-nightly.1"],
  ]) {
    repo.git("checkout", branch!);
    expect(await repo.dryRun()).toContain("no new version is released");
    repo.git("commit", "--allow-empty", "-m", "feat: add release fixture feature");
    repo.git("push", "origin", branch!);
    expect(await repo.dryRun()).toContain(`Published release ${version} on`);
  }
}, 60_000);

test.concurrent("BREAKING CHANGE bumps minor while 0.x, and major after 1.0.0", async () => {
  using repo = fixture();

  repo.git("commit", "--allow-empty", "-m", "feat: change contract\n\nBREAKING CHANGE: require the new contract");
  repo.git("push", "origin", "main");
  expect(await repo.dryRun()).toContain("Published release 0.2.0 on");
  repo.git("tag", "v1.0.0");
  repo.git("commit", "--allow-empty", "-m", "feat: replace contract\n\nBREAKING CHANGE: remove the old contract");
  repo.git("push", "origin", "main", "--tags");
  expect(await repo.dryRun()).toContain("Published release 2.0.0 on");
  const sha = repo.git("rev-parse", "HEAD");
  repo.git("push", "origin", `${sha}:refs/heads/dev`);
  repo.git("checkout", "--detach", sha);
  repo.releases([{ tag_name: "v1.0.0", draft: false, prerelease: false }]);
  expect(await runPinned(repo.cwd, "dev", sha)).toContain("Published release 2.0.0-nightly.1 on");
}, 60_000);

const releaseRecord = (tag_name: string, draft = false) => ({ tag_name, draft, prerelease: tag_name.includes("-") });

test.concurrent("public Beta closes old Nightly drafts while a newer Nightly leaves its Stable promotion intact", async () => {
  using repo = fixture();
  repo.git("tag", "v0.5.0");
  repo.git("checkout", "dev");
  repo.git("commit", "--allow-empty", "-m", "feat: feature for stabilization");
  const betaSha = repo.git("rev-parse", "HEAD");
  repo.git("tag", "v0.6.0-nightly.4");
  repo.git("notes", "--ref=semantic-release-v0.6.0-nightly.4", "add", "-m", '{"channels":["nightly"]}');
  repo.git("branch", "-f", "next", betaSha);
  repo.git("commit", "--allow-empty", "-m", "fix: first change in the next train");
  const nightlySha = repo.git("rev-parse", "HEAD");
  repo.git("push", "origin", "next", "dev", "--tags", "refs/notes/*:refs/notes/*");
  const published = ["v0.5.0", "v0.6.0-nightly.4"].map((tag) => releaseRecord(tag));
  repo.releases(published);
  await runPinned(repo.cwd, "dev", nightlySha, false, "0.6.0-nightly.5");

  const oldDraft = releaseRecord("v0.6.0-nightly.5", true);
  repo.git("checkout", "--detach", betaSha);
  await runPinned(repo.cwd, "next", betaSha, false, "0.6.0-beta.1");
  repo.releases([...published, oldDraft, releaseRecord("v0.6.0-beta.1", true)]);
  repo.git("checkout", "--detach", nightlySha);
  expect(await runPinned(repo.cwd, "dev", nightlySha)).toContain("Resuming v0.6.0-nightly.5");
  published.push(releaseRecord("v0.6.0-beta.1"));
  repo.releases([...published, oldDraft]);
  repo.git("checkout", "--detach", betaSha);
  expect(await runPinned(repo.cwd, "dev", betaSha)).toContain("no new version is released");
  repo.git("checkout", "--detach", "v0.5.0");
  expect(await runPinned(repo.cwd, "dev", repo.git("rev-parse", "HEAD"))).toContain("no new version is released");
  repo.git("checkout", "--detach", nightlySha);

  await expect(runPinned(repo.cwd, "dev", nightlySha, false, "0.6.0-nightly.5")).rejects.toThrow(
    "Planned 0.6.0-nightly.5 but the release would be 0.7.0-nightly.1",
  );
  expect(await runPinned(repo.cwd, "dev", nightlySha)).toContain("The next release version is 0.7.0-nightly.1");
  repo.releases([...published, releaseRecord(oldDraft.tag_name)]);
  expect(await runPinned(repo.cwd, "dev", nightlySha)).toContain("The next release version is 0.7.0-nightly.1");
  await runPinned(repo.cwd, "dev", nightlySha, false, "0.7.0-nightly.1");
  expect(repo.git("ls-remote", "origin", "refs/tags/v0.6.0-nightly.5")).toBe(
    `${nightlySha}	refs/tags/v0.6.0-nightly.5`,
  );

  const draftPath = join(repo.cwd, "draft.json");
  const draft = readFileSync(draftPath, "utf8");
  rmSync(draftPath);
  expect(await runPinned(repo.cwd, "dev", nightlySha, false, "0.7.0-nightly.1")).toContain("Resuming v0.7.0-nightly.1");
  expect(JSON.parse(readFileSync(draftPath, "utf8"))).toEqual(JSON.parse(draft));
  expect(draft).toContain("/compare/v0.6.0-beta.1...v0.7.0-nightly.1");

  published.push(releaseRecord("v0.7.0-nightly.1"));
  repo.releases(published);
  repo.git("checkout", "main");
  repo.git("merge", "--ff-only", betaSha);
  repo.git("push", "origin", "main");
  expect(await runPinned(repo.cwd, "main", betaSha, false, "0.6.0")).toContain("Published release 0.6.0 on default");
  expect(repo.git("rev-parse", "v0.6.0^{commit}")).toBe(betaSha);
  repo.git("commit", "--allow-empty", "-m", "docs: explain promotion");
  repo.git("push", "origin", "main");
  expect(await runPinned(repo.cwd, "main", repo.git("rev-parse", "HEAD"))).toContain("no new version is released");
}, 60_000);

test.concurrent.each([{ annotated: false }, { annotated: true }])(
  "nightly.147 remains visible beside beta.1 (annotated promotion: $annotated)",
  async ({ annotated }) => {
    using repo = fixture();
    repo.git("checkout", "dev");
    repo.git("commit", "--allow-empty", "-m", "feat: previous nightly");
    repo.git("tag", "v0.2.0-nightly.146");
    repo.git("notes", "--ref=semantic-release-v0.2.0-nightly.146", "add", "-m", '{"channels":["nightly"]}');
    repo.git("commit", "--allow-empty", "-m", "fix: promoted nightly");
    const promoted = repo.git("rev-parse", "HEAD");
    repo.git("tag", "v0.2.0-nightly.147");
    repo.git("notes", "--ref=semantic-release-v0.2.0-nightly.147", "add", "-m", '{"channels":["nightly"]}');
    repo.git("tag", ...(annotated ? ["-a", "-m", "Beta promotion"] : []), "v0.2.0-beta.1");
    repo.git("notes", "--ref=semantic-release-v0.2.0-beta.1", "add", "-m", '{"channels":["beta"]}', "v0.2.0-beta.1");
    repo.git("branch", "-f", "next", promoted);
    repo.git("commit", "--allow-empty", "-m", "fix: first change after promotion");
    const sha = repo.git("rev-parse", "HEAD");
    repo.git("push", "origin", "dev", "next", "--tags", "refs/notes/*:refs/notes/*");
    const refs = repo.git("ls-remote", "origin");
    const output = await runPinned(repo.cwd, "dev", sha);
    expect(output).toContain("Found git tag v0.2.0-nightly.147 associated with version 0.2.0-nightly.147");
    expect(output).toContain("Found 1 commits since last release");
    expect(output).toContain("The next release version is 0.2.0-nightly.148");
    expect(repo.git("ls-remote", "origin")).toBe(refs);
    expect(repo.git("notes", "--ref=semantic-release-v0.2.0-nightly.147", "show", "v0.2.0-nightly.147")).toBe(
      '{"channels":["nightly"]}',
    );
    expect(repo.git("notes", "--ref=semantic-release-v0.2.0-beta.1", "show", "v0.2.0-beta.1")).toBe(
      '{"channels":["beta"]}',
    );
  },
  60_000,
);

test.concurrent("Beta fixes increment the counter until the stable branch reserves the core", async () => {
  using repo = fixture();
  const published: ReturnType<typeof releaseRecord>[] = [];

  const commitNext = (message: string) => {
    repo.git("checkout", "next");
    repo.git("commit", "--allow-empty", "-m", message);
    repo.git("push", "origin", "next");

    return repo.git("rev-parse", "HEAD");
  };

  const publishBeta = async (sha: string, version: string) => {
    expect(await runPinned(repo.cwd, "next", sha, false, version)).toContain(`Published release ${version} on beta`);
    published.push(releaseRecord(`v${version}`));
    repo.releases(published);
  };

  await publishBeta(commitNext("feat: stabilize a feature"), "0.2.0-beta.1");
  const tested = commitNext("fix: update the candidate");
  await publishBeta(tested, "0.2.0-beta.2");
  const late = commitNext("fix: prepare a follow-up after stable");

  await runPinned(repo.cwd, "next", late, false, "0.2.0-beta.3");
  repo.releases([...published, releaseRecord("v0.2.0-beta.3", true)]);
  repo.git("push", "origin", `${tested}:refs/heads/main`);
  expect(repo.remoteTags()).not.toContain("v0.2.0");
  expect(await runPinned(repo.cwd, "next", late)).toContain("The next release version is 0.2.1-beta.1");
  await expect(runPinned(repo.cwd, "next", late, false, "0.2.0-beta.3")).rejects.toThrow(
    "Planned 0.2.0-beta.3 but the release would be 0.2.1-beta.1",
  );
  repo.git("checkout", "--detach", tested);
  await runPinned(repo.cwd, "main", tested, false, "0.2.0");
  repo.git("checkout", "--detach", late);
  await publishBeta(late, "0.2.1-beta.1");
  expect(repo.git("ls-remote", "origin", "refs/tags/v0.2.0-beta.3")).toBe(`${late}	refs/tags/v0.2.0-beta.3`);

  repo.git("checkout", "--detach", tested);
  expect(await runPinned(repo.cwd, "main", tested)).toContain("Resuming v0.2.0");
  repo.releases([...published, releaseRecord("v0.2.0")]);
  repo.git("checkout", "dev");
  repo.git("commit", "--allow-empty", "-m", "docs: describe the beta fix");
  repo.git("merge", "--no-ff", late, "-m", "chore: back-merge the tested fixes");
  repo.git("push", "origin", "dev");
  expect(await runPinned(repo.cwd, "dev", repo.git("rev-parse", "HEAD"))).toContain("no new version is released");
  repo.git("commit", "--allow-empty", "-m", "fix: first development-only change");
  repo.git("push", "origin", "dev");
  expect(await runPinned(repo.cwd, "dev", repo.git("rev-parse", "HEAD"))).toContain("0.3.0-nightly.1");
}, 60_000);

test.concurrent("legacy channel notes remain readable beside tag-specific promotion notes", async () => {
  using repo = fixture();
  repo.git("checkout", "dev");
  repo.git("commit", "--allow-empty", "-m", "feat: legacy nightly");
  repo.git("tag", "v0.2.0-nightly.1");
  repo.git("notes", "--ref=semantic-release", "add", "-m", '{"channels":["nightly"]}');
  repo.git("tag", "v0.2.0-beta.1");
  repo.git("notes", "--ref=semantic-release-v0.2.0-beta.1", "add", "-m", '{"channels":["beta"]}');
  repo.git("commit", "--allow-empty", "-m", "fix: change after legacy nightly");
  repo.git("push", "origin", "dev", "--tags", "refs/notes/*:refs/notes/*");
  // Exercise the real semantic-release CLI entrypoint once against the fixture's release.config.mjs.
  expect(await repo.cliDryRun()).toContain("The next release version is 0.2.0-nightly.2");
}, 60_000);

test.concurrent.each([{ dry: true }, { dry: false }])(
  "existing tags outside branch history fail before tagging (dry run: $dry)",
  async ({ dry }) => {
    using repo = fixture();
    repo.git("checkout", "dev");
    repo.git("commit", "--allow-empty", "-m", "feat: current feature");
    const sha = repo.git("rev-parse", "HEAD");
    repo.git("push", "origin", "dev");
    repo.git("checkout", "--detach", "v0.1.0");
    repo.git("commit", "--allow-empty", "-m", "feat: conflicting history");
    repo.git("tag", "v0.2.0-nightly.1");
    repo.git("push", "origin", "--tags");
    repo.git("checkout", "dev");
    const refs = repo.git("ls-remote", "origin");
    const local = repo.git("show-ref");
    const message = "Release computed v0.2.0-nightly.1, but that tag already exists; nothing was tagged";
    await expect(runPinned(repo.cwd, "dev", sha, dry)).rejects.toThrow(message);
    await expect(repo.release(dry)).rejects.toThrow(message);
    expect(repo.git("ls-remote", "origin")).toBe(refs);
    expect(repo.git("show-ref")).toBe(local);
    expect(() => readFileSync(join(repo.cwd, "draft.json"))).toThrow();
  },
  60_000,
);

test.concurrent.each([
  ["dev", "0.2.0-nightly.1", "0.2.0-nightly.2"],
  ["next", "0.2.0-beta.1", "0.2.0-beta.2"],
  ["main", "0.2.0", "0.2.1"],
])(
  "%s releases consecutive pinned snapshots after the branch moves",
  async (branch, first, second) => {
    using repo = fixture();
    repo.git("checkout", branch!);
    repo.git("commit", "--allow-empty", "-m", "feat: first merge");
    const pinned = repo.git("rev-parse", "HEAD");
    repo.git("commit", "--allow-empty", "-m", "fix: second merge");
    const newer = repo.git("rev-parse", "HEAD");
    repo.git("push", "origin", branch!);

    if (branch === "main") {
      repo.git("tag", "-a", "v0.2.0-beta.1", pinned, "-m", "Beta promotion");
      repo.git("tag", "v0.2.1-beta.1", newer);
      repo.git("push", "origin", "--tags");
      repo.releases([releaseRecord("v0.2.0-beta.1"), releaseRecord("v0.2.1-beta.1")]);
    }

    const previousTags = repo.remoteTags();
    repo.git("checkout", "--detach", pinned);
    // The branch has already moved before planning, then moves again during checks/builds.
    expect(await runPinned(repo.cwd, branch!, pinned)).toContain(`Published release ${first} on`);
    expect(repo.remoteTags()).toEqual(previousTags);
    repo.git("checkout", branch!);
    repo.git("reset", "--hard", newer);
    repo.git("commit", "--allow-empty", "-m", "fix: third merge");
    const tip = repo.git("rev-parse", "HEAD");
    repo.git("push", "origin", branch!);

    repo.git("checkout", "--detach", pinned);
    await expect(runPinned(repo.cwd, branch!, pinned, false, second)).rejects.toThrow(
      `Planned ${second} but the release would be ${first}`,
    );
    expect(repo.remoteTags()).toEqual(previousTags);
    expect(await runPinned(repo.cwd, branch!, pinned, false, first)).toContain(`Published release ${first} on`);
    expect(repo.git("ls-remote", "origin", `refs/tags/v${first}`)).toBe(`${pinned}\trefs/tags/v${first}`);
    expect(repo.git("ls-remote", "origin", `refs/heads/${branch}`)).toBe(`${tip}\trefs/heads/${branch}`);
    const noteRef = `refs/notes/semantic-release-v${first}`;
    expect(repo.git("ls-remote", "origin", noteRef)).toBe(`${repo.git("rev-parse", noteRef)}\t${noteRef}`);
    const draft = JSON.parse(readFileSync(join(repo.cwd, "draft.json"), "utf8"));
    expect(draft).toEqual(
      expect.objectContaining({
        tag_name: `v${first}`,
        target_commitish: pinned,
        draft: true,
        prerelease: branch !== "main",
      }),
    );
    expect(draft.body).toContain("first merge");
    expect(draft.body).not.toContain("second merge");
    expect(draft.body).not.toContain("canopy-release-snapshot-");
    expect(draft.body).toContain(`/compare/v0.1.0...v${first}`);
    // Only after A finishes may B plan. Its own pinned SHA can also be behind the current tip.
    repo.git("update-ref", "-d", noteRef);
    repo.git("checkout", "--detach", newer);
    expect(await runPinned(repo.cwd, branch!, newer)).toContain(`Published release ${second} on`);
    expect(await runPinned(repo.cwd, branch!, newer, false, second)).toContain(`Published release ${second} on`);
    expect(repo.git("ls-remote", "origin", `refs/tags/v${second}`)).toBe(`${newer}\trefs/tags/v${second}`);
    expect(repo.remoteTags()).toEqual([...previousTags, `v${first}`, `v${second}`].sort());
    const notes = JSON.parse(readFileSync(join(repo.cwd, "draft.json"), "utf8")).body;
    expect(notes).toContain(`/compare/v0.1.0...v${second}`);
    expect(notes).toContain("first merge");
    expect(notes).toContain("second merge");
    expect(notes).not.toContain("third merge");
  },
  60_000,
);

test.concurrent("Nightly notes span drafts and bare reservations from the last public release, including on recovery", async () => {
  using repo = fixture();
  repo.git("checkout", "dev");
  const tag = (n: number) => `v0.2.0-nightly.${n}`;
  const records = [releaseRecord(tag(28)), releaseRecord(tag(29), true), releaseRecord(tag(31), true)];
  repo.releases(records);

  for (const [index, header] of [
    "fix: already shipped",
    "feat: workflows",
    "perf: faster sync",
    "fix: previews",
  ].entries()) {
    repo.git("commit", "--allow-empty", "-m", header);
    const name = tag(28 + index);
    repo.git("tag", name);
    repo.git("notes", `--ref=semantic-release-${name}`, "add", "-m", '{"channels":["nightly"]}');
  }

  repo.git("commit", "--allow-empty", "-m", "fix: desktop update");
  repo.git("push", "origin", "dev", "--tags", "refs/notes/*:refs/notes/*");
  const sha = repo.git("rev-parse", "HEAD");
  const path = join(repo.cwd, "draft.json");
  await runPinned(repo.cwd, "dev", sha, false, "0.2.0-nightly.32");
  const draft = JSON.parse(readFileSync(path, "utf8"));
  expect(draft.body).toContain(`/compare/${tag(28)}...${tag(32)}`);
  expect(draft.body).not.toContain("already shipped");

  for (const title of ["workflows", "faster sync", "previews", "desktop update"]) expect(draft.body).toContain(title);

  rmSync(path);
  await runPinned(repo.cwd, "dev", sha, false, "0.2.0-nightly.32");
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(draft);
}, 60_000);

test.concurrent("Mobile-only Nightly reserves a version without a GitHub Release and can later publish that exact tag", async () => {
  using repo = fixture();
  const version = "0.2.0-nightly.1";
  const tag = `v${version}`;

  repo.git("checkout", "dev");
  repo.git("commit", "--allow-empty", "-m", "feat(mobile): add an expo feature");
  const mobile = repo.git("rev-parse", "HEAD");

  repo.git("commit", "--allow-empty", "-m", "fix(desktop): fix the updater");
  const desktop = repo.git("rev-parse", "HEAD");

  repo.git("push", "origin", "dev");
  repo.git("checkout", "--detach", mobile);
  await runPinned(repo.cwd, "dev", mobile, false, version, "dev", "mobile-only");
  expect(repo.git("ls-remote", "origin", `refs/tags/${tag}`)).toBe(`${mobile}\trefs/tags/${tag}`);
  expect(() => readFileSync(join(repo.cwd, "draft.json"))).toThrow();

  expect(await runPinned(repo.cwd, "dev", mobile, false, version, "dev", "mobile-only")).toContain(`Resuming ${tag}`);
  expect(() => readFileSync(join(repo.cwd, "draft.json"))).toThrow();

  repo.git("checkout", "--detach", desktop);
  expect(await runPinned(repo.cwd, "dev", desktop)).toContain("Published release 0.2.0-nightly.2 on");

  repo.git("checkout", "--detach", mobile);
  expect(await runPinned(repo.cwd, "dev", mobile, false, version)).toContain(`Resuming ${tag}`);
  const draft = JSON.parse(readFileSync(join(repo.cwd, "draft.json"), "utf8"));

  expect(draft).toMatchObject({ tag_name: tag, target_commitish: mobile, draft: true });
}, 60_000);

test.concurrent("Release refuses a pinned SHA removed from the branch by a force push", async () => {
  using repo = fixture();
  repo.git("checkout", "dev");
  repo.git("commit", "--allow-empty", "-m", "feat: removed feature");
  const pinned = repo.git("rev-parse", "HEAD");
  repo.git("push", "origin", "dev");
  repo.git("reset", "--hard", "v0.1.0");
  repo.git("commit", "--allow-empty", "-m", "fix: replacement history");
  repo.git("push", "--force", "origin", "dev");
  repo.git("checkout", "--detach", pinned);
  await expect(runPinned(repo.cwd, "dev", pinned)).rejects.toThrow("refusing rewritten history");
  await expect(runPinned(repo.cwd, "dev", pinned, false)).rejects.toThrow("refusing rewritten history");
  expect(repo.remoteTags()).toEqual(["v0.1.0"]);
});

test.concurrent.each([
  ["dev", "0.2.0-nightly.1"],
  ["next", "0.2.0-beta.1"],
  ["main", "0.2.0"],
])(
  "%s resumes the reserved version after a lost draft POST without changing any refs",
  async (branch, version) => {
    using repo = fixture();
    repo.git("checkout", branch!);
    repo.git("commit", "--allow-empty", "-m", "feat(web): reserved feature (#600)\n\nA long PR body");
    const sha = repo.git("rev-parse", "HEAD");
    repo.git("push", "origin", branch!);

    if (branch === "main") {
      repo.git("tag", "v0.2.0-beta.1", sha);
      repo.git("push", "origin", "--tags");
      repo.releases([releaseRecord("v0.2.0-beta.1")]);
    }

    await runPinned(repo.cwd, branch!, sha, false, version);
    const tag = `v${version}`;
    const refs = repo.git("ls-remote", "origin");
    const original = readFileSync(join(repo.cwd, "draft.json"), "utf8");
    rmSync(join(repo.cwd, "draft.json"));
    repo.git("commit", "--allow-empty", "-m", "fix: later commit");
    repo.git("push", "origin", branch!);
    repo.git("checkout", "--detach", sha);
    const movedRefs = repo.git("ls-remote", "origin");
    expect(movedRefs).not.toBe(refs);
    expect(await runPinned(repo.cwd, branch!, sha, true, "", "dev")).toContain(`Resuming ${tag}`);
    expect(() => readFileSync(join(repo.cwd, "draft.json"))).toThrow();
    await expect(runPinned(repo.cwd, branch!, sha, false, "9.9.9")).rejects.toThrow("but the existing tag is");
    expect(await runPinned(repo.cwd, branch!, sha, false, version, "dev")).toContain(`Resuming ${tag}`);
    const recovered = readFileSync(join(repo.cwd, "draft.json"), "utf8");
    expect(JSON.parse(recovered)).toEqual(JSON.parse(original));
    expect(recovered).not.toContain("later commit");
    expect(recovered).not.toContain("A long PR body");
    await runPinned(repo.cwd, branch!, sha, false, version);
    expect(readFileSync(join(repo.cwd, "draft.json"), "utf8")).toBe(recovered);
    writeFileSync(join(repo.cwd, "draft.json"), JSON.stringify({ ...JSON.parse(recovered), draft: false }));
    expect(await runPinned(repo.cwd, branch!, sha, false, version)).not.toContain("Resuming");
    expect(repo.git("ls-remote", "origin")).toBe(movedRefs);
  },
  60_000,
);

test.concurrent("recovery refuses ambiguous tags and missing channel metadata", async () => {
  using repo = fixture();
  repo.git("checkout", "next");
  repo.git("commit", "--allow-empty", "-m", "feat: reserve beta");
  const sha = repo.git("rev-parse", "HEAD");
  repo.git("push", "origin", "next");
  repo.git("tag", "v0.2.0-beta.1");
  repo.git("push", "origin", "--tags");
  await expect(runPinned(repo.cwd, "next", sha)).rejects.toThrow();
  repo.git("notes", "--ref=semantic-release-v0.2.0-beta.1", "add", "-m", '{"channels":["nightly"]}', "v0.2.0-beta.1");
  repo.git("push", "origin", "refs/notes/semantic-release-v0.2.0-beta.1");
  await expect(runPinned(repo.cwd, "next", sha)).rejects.toThrow("metadata for this channel");
  repo.git("tag", "v0.2.0-beta.2");
  repo.git("push", "origin", "--tags");
  await expect(runPinned(repo.cwd, "next", sha)).rejects.toThrow("Multiple release tags");
});
