import { expect, test } from "bun:test";
import type { JsonValue } from "@canopy/domain/json";
import { latestRuns, loadPromotion, type PromotionAdapters } from "./promotion-data.ts";
import { DAY, selectPromotion } from "./promotion-policy.ts";

test("a 555-commit range keeps paginated exact-commit gates within the API budget", async () => {
  const history = Array.from({ length: 555 }, (_, i) => (i + 1).toString(16).padStart(40, "0"));
  const target = "0".repeat(40);
  const now = Date.parse("2026-11-13T12:00:00Z");
  const tags = ["v0.2.0-nightly.1", "v0.2.0-nightly.2"];
  const publishedAt = new Date(now - DAY).toISOString();

  const runs: JsonValue[] = history.map((sha, i) => ({
    id: i + 1,
    head_sha: sha,
    head_branch: "dev",
    status: "completed",
    conclusion: "success",
    run_number: i + 1,
    run_attempt: 1,
  }));

  // An older green run cannot override a newer failed attempt. Other branches cannot prove dev readiness.
  runs.push({
    id: 555,
    head_sha: history[554]!,
    head_branch: "dev",
    status: "completed",
    conclusion: "failure",
    run_number: 555,
    run_attempt: 2,
  });
  runs.push({
    id: 999,
    head_sha: history[554]!,
    head_branch: "next",
    status: "completed",
    conclusion: "success",
    run_number: 999,
    run_attempt: 1,
  });
  // More than 1,000 runs: branch-filtered GitHub searches would silently truncate this evidence.
  runs.unshift(
    ...Array.from({ length: 600 }, (_, i) => ({
      id: 1000 + i,
      head_sha: "unrelated",
      head_branch: "main",
      status: "completed",
      conclusion: "success",
      run_number: 1000 + i,
      run_attempt: 1,
    })),
  );
  let reads = 0;
  const smokeRuns: string[] = [];

  const adapters: PromotionAdapters = {
    releaseRevision() {
      throw new Error("Push runs do not need revision artifacts");
    },
    git(...args) {
      if (args[0] === "fetch") return "";

      if (args[0] === "merge-base") return target;

      if (args[0] === "rev-list") return history.join("\n");

      if (args[0] === "rev-parse") {
        const release = tags.findIndex((tag) => args[1] === `${tag}^{commit}`);

        if (release !== -1) return history[553 + release]!;

        if (args[1] === "origin/dev") return history.at(-1)!;

        if (args[1] === "origin/next") return target;

        return target;
      }

      if (args.includes("--format=%ct")) return String((now - 2 * DAY) / 1000);

      if (args.includes("--format=%B")) return "feat: feature";
      throw new Error(`Unexpected git read: ${args.join(" ")}`);
    },
    api(path, method = "GET") {
      expect(method).toBe("GET");
      reads++;
      const url = new URL(`https://fixture.invalid/${path}`);
      const page = Number(url.searchParams.get("page"));

      if (path.includes("/workflows/")) {
        expect(url.searchParams.has("branch")).toBe(false);

        return { workflow_runs: runs.slice((page - 1) * 100, page * 100) };
      }

      smokeRuns.push(path);

      return {
        jobs: ["linux-x64", "linux-arm64", "darwin-arm64", "windows-x64"].map((platform) => ({
          name: `smoke (${platform}, fixture)`,
          conclusion: "success",
        })),
      };
    },
    pages(path) {
      reads++;

      if (path.includes("/pulls?"))
        return [
          {
            number: 68,
            merged_at: "2026-11-01",
            merge_commit_sha: history[0]!,
            base: { ref: "dev" },
            body: "",
            labels: [],
          },
        ];

      if (path.includes("/releases?"))
        return [
          { tag_name: "v0.1.0", draft: false, prerelease: false },
          ...tags.map((tag) => ({
            tag_name: tag,
            draft: false,
            prerelease: true,
            published_at: publishedAt,
            assets: [{ name: "manifest.json", updated_at: publishedAt }],
          })),
        ];

      if (path.includes("/issues?")) return [];
      throw new Error(`Unexpected GitHub read: ${path}`);
    },
  };

  const input = await loadPromotion("fixture/canopy", "dev-next", DAY, adapters, now);
  expect(selectPromotion(input).sha).toBe(history[553]!);
  expect(selectPromotion(input).sha).toBe(history[553]!);
  expect(input.commits[0]!.prs[0]!.number).toBe(68);
  expect(smokeRuns).toEqual([]);
  expect(reads).toBeLessThan(20);
});

function recoveryFixture(path: "dev-next" | "next-main" = "next-main", ci: "verified" | "legacy" = "verified") {
  const sha = "a".repeat(40),
    target = "0".repeat(40),
    workflowSha = "b".repeat(40);

  const source = path === "dev-next" ? "dev" : "next";
  const tag = path === "dev-next" ? "v0.2.0-nightly.1" : "v0.2.0-beta.1";
  const now = Date.parse("2026-11-13T12:00:00Z");

  const runs = [
    {
      id: 335,
      event: "workflow_dispatch",
      head_branch: "dev",
      head_sha: workflowSha,
      status: "completed",
      conclusion: "success",
      run_number: 335,
      run_attempt: 1,
    },
  ];

  const revision = { sha, branch: source };
  const artifact = { id: 12, name: "release-revision", expired: false };

  const checks =
    ci === "verified"
      ? ["Verified CI"]
      : [
          ...["linux-x64", "linux-arm64", "darwin-arm64", "windows-x64"].map(
            (platform) => `smoke (${platform}, fixture)`,
          ),
          "checks / Typecheck, tests, builds",
        ];

  const jobs = [...checks, "release", "publish-desktop"].map((name) => ({ name, conclusion: "success" }));

  const releases: JsonValue[] = [
    {
      tag_name: tag,
      draft: false,
      prerelease: true,
      published_at: new Date(now - 5 * DAY).toISOString(),
      assets: [{ name: "manifest.json", updated_at: new Date(now - 5 * DAY).toISOString() }],
    },
  ];

  releases.push({ tag_name: "v0.1.0", draft: false, prerelease: false });

  const reads: string[] = [];

  const adapters: PromotionAdapters = {
    git(...args) {
      if (args[0] === "fetch") return "";

      if (args[0] === "merge-base") return target;

      if (args[0] === "rev-list") return args[3] === `${sha}..${workflowSha}` ? "" : sha;

      if (args[0] === "rev-parse") {
        if (args[1] === `origin/${source}` || args[1] === `${tag}^{commit}` || args[1] === `refs/tags/${tag}^{commit}`)
          return sha;

        if (args[1] === "origin/dev") return workflowSha;

        return target;
      }

      if (args.includes("--format=%ct")) return String((now - 6 * DAY) / 1000);

      if (args.includes("--format=%B")) return "feat: recovered feature";
      throw new Error(`Unexpected git read: ${args.join(" ")}`);
    },
    api(path, method = "GET") {
      expect(method).toBe("GET");
      reads.push(path);

      if (path.includes("/workflows/")) return { workflow_runs: runs };

      if (path.includes("/335/artifacts?")) return { artifacts: [artifact] };

      if (path.includes("/335/jobs?")) return { jobs };
      throw new Error(`Unexpected GitHub read: ${path}`);
    },
    pages(path) {
      return path.includes("/releases?") ? releases : [];
    },
    releaseRevision(repo, id) {
      expect(repo).toBe("fixture/canopy");
      expect(id).toBe(12);

      if (revision.branch === "legacy") return;

      return revision;
    },
  };

  const load = () => loadPromotion("fixture/canopy", path, 3 * DAY, adapters, now);

  return { sha, target, workflowSha, runs, revision, artifact, jobs, releases, reads, load };
}

test.each(["verified", "legacy"] as const)("%s CI uses the artifact SHA for either promotion path", async (ci) => {
  for (const path of ["dev-next", "next-main"] as const) {
    const f = recoveryFixture(path, ci);
    const input = await f.load();
    expect(input.commits[0]!.green).toBe(true);
    expect(selectPromotion(input).sha).toBe(f.sha);
    expect(f.reads.some((path) => path.includes("/335/jobs?"))).toBe(true);
  }
});

test("a newer recovery wins over an older push's later cancelled attempt, regardless of API order", async () => {
  for (const reverse of [false, true]) {
    const f = recoveryFixture();
    f.runs.push({
      id: 333,
      event: "push",
      head_branch: "next",
      head_sha: f.sha,
      status: "completed",
      conclusion: "cancelled",
      run_number: 333,
      run_attempt: 2,
    });

    if (reverse) f.runs.reverse();
    expect(selectPromotion(await f.load()).sha).toBe(f.sha);
  }
});

test("dispatch artifacts cannot spoof another branch, SHA, ref, event or an expired/missing revision", async () => {
  for (const scenario of ["branch", "sha", "short", "newline", "ref", "push", "expired", "missing", "legacy"]) {
    const f = recoveryFixture();

    if (scenario === "branch") f.revision.branch = "main";

    if (scenario === "legacy") f.revision.branch = "legacy";

    if (scenario === "sha") f.revision.sha = f.workflowSha;

    if (scenario === "short") f.revision.sha = f.sha.slice(0, 7);

    if (scenario === "newline") f.revision.sha += "\n";

    if (scenario === "ref") f.runs[0]!["head_branch"] = "feature";

    if (scenario === "push") f.runs[0]!["event"] = "push";

    if (scenario === "expired") f.artifact["expired"] = true;

    if (scenario === "missing") f.artifact["name"] = "unrelated";
    expect(selectPromotion(await f.load()).sha, scenario).toBe(f.target);
  }
});

test("same-branch dispatches never use the workflow head SHA as fallback", async () => {
  const f = recoveryFixture();
  f.runs[0]!["head_branch"] = "next";
  f.runs[0]!["head_sha"] = f.sha;
  f.revision.sha = f.workflowSha;
  expect(selectPromotion(await f.load()).sha).toBe(f.target);
});

test("push and scheduled runs retain their exact-head gates without reading recovery artifacts", async () => {
  for (const event of ["push", "schedule"]) {
    const f = recoveryFixture();
    f.runs[0]!["event"] = event;
    f.runs[0]!["head_branch"] = "next";
    f.runs[0]!["head_sha"] = f.sha;
    f.revision.branch = "main";
    expect(selectPromotion(await f.load()).sha).toBe(f.sha);
    expect(f.reads.some((path) => path.includes("/artifacts?"))).toBe(false);
  }
});

test("green recovery needs a public release with a manifest and a successful run", async () => {
  for (const scenario of ["no-release", "draft", "no-manifest", "failure", "pending"]) {
    const f = recoveryFixture("dev-next");

    if (scenario === "no-release") f.releases.shift();

    if (scenario === "draft") f.releases[0] = { tag_name: "v0.2.0-nightly.1", draft: true, prerelease: true };

    if (scenario === "no-manifest")
      f.releases[0] = { tag_name: "v0.2.0-nightly.1", draft: false, prerelease: true, assets: [] };

    if (scenario === "failure") f.runs[0]!["conclusion"] = "failure";

    if (scenario === "pending") f.runs[0]!["status"] = "in_progress";
    expect(selectPromotion(await f.load()).sha, scenario).toBe(f.target);
  }
});

test.each(["verified", "legacy"] as const)(
  "%s recovery requires every verification and publication job",
  async (ci) => {
    const f = recoveryFixture("dev-next", ci);

    for (const job of f.jobs) {
      job.conclusion = "skipped";
      expect(selectPromotion(await f.load()).sha, job.name).toBe(f.target);
      job.conclusion = "success";
    }
  },
);

test("newer failed runs and newer failed attempts still block recovery readiness", async () => {
  for (const scenario of ["new-run", "new-attempt"]) {
    const f = recoveryFixture();
    f.runs.push({
      ...f.runs[0]!,
      event: scenario === "new-run" ? "push" : "workflow_dispatch",
      head_branch: "next",
      head_sha: f.sha,
      conclusion: "failure",
      run_number: scenario === "new-run" ? 336 : 335,
      run_attempt: 2,
    });
    expect(selectPromotion(await f.load()).sha).toBe(f.target);
  }
});

test("historical workflow_dispatch runs older than the candidate window skip artifacts and stop pagination early", async () => {
  const sha = "c".repeat(40),
    target = "0".repeat(40),
    workflowSha = "d".repeat(40);

  const now = Date.parse("2026-11-13T12:00:00Z");
  const landedAt = now - 2 * DAY;
  const publishedAt = new Date(now - DAY).toISOString();

  const page1: JsonValue[] = [
    {
      id: 500,
      event: "workflow_dispatch",
      head_branch: "dev",
      head_sha: workflowSha,
      status: "completed",
      conclusion: "success",
      run_number: 500,
      run_attempt: 1,
      created_at: new Date(now - DAY).toISOString(),
    },
    ...Array.from({ length: 99 }, (_, i) => ({
      id: 499 - i,
      event: "workflow_dispatch",
      head_branch: "dev",
      head_sha: workflowSha,
      status: "completed",
      conclusion: "success",
      run_number: 499 - i,
      run_attempt: 1,
      created_at: new Date(now - 10 * DAY - i * 60_000).toISOString(),
    })),
  ];

  const runPages: number[] = [];
  const artifactRuns: number[] = [];
  const revisionArtifacts: number[] = [];

  const adapters: PromotionAdapters = {
    git(...args) {
      if (args[0] === "fetch") return "";

      if (args[0] === "merge-base") return target;

      if (args[0] === "rev-list") return sha;

      if (args[0] === "rev-parse") {
        if (args[1] === "origin/dev" || args[1] === "v0.2.0-nightly.1^{commit}") return sha;

        return target;
      }

      if (args.includes("--format=%ct")) return String(landedAt / 1000);

      if (args.includes("--format=%B")) return "feat: recent feature";
      throw new Error(`Unexpected git read: ${args.join(" ")}`);
    },
    api(path, method = "GET") {
      expect(method).toBe("GET");
      const url = new URL(`https://fixture.invalid/${path}`);

      if (path.includes("/workflows/")) {
        const page = Number(url.searchParams.get("page"));
        runPages.push(page);

        if (page === 1) return { workflow_runs: page1 };
        throw new Error(`Should not paginate historical workflow runs page ${page}`);
      }

      const artifactsMatch = path.match(/\/runs\/(\d+)\/artifacts\?/);

      if (artifactsMatch) {
        const runId = Number(artifactsMatch[1]);
        artifactRuns.push(runId);

        if (runId !== 500) throw new Error(`Should not read artifacts for old run ${runId}`);

        return { artifacts: [{ id: 50, name: "release-revision", expired: false }] };
      }

      if (path.includes("/500/jobs?"))
        return {
          jobs: ["Verified CI", "release", "publish-desktop"].map((name) => ({ name, conclusion: "success" })),
        };
      throw new Error(`Unexpected GitHub read: ${path}`);
    },
    pages(path) {
      if (path.includes("/releases?"))
        return [
          { tag_name: "v0.1.0", draft: false, prerelease: false },
          {
            tag_name: "v0.2.0-nightly.1",
            draft: false,
            prerelease: true,
            published_at: publishedAt,
            assets: [{ name: "manifest.json", updated_at: publishedAt }],
          },
        ];

      return [];
    },
    releaseRevision(_repo, id) {
      revisionArtifacts.push(id);

      return { sha, branch: "dev" };
    },
  };

  const input = await loadPromotion("fixture/canopy", "dev-next", DAY, adapters, now);
  expect(selectPromotion(input).sha).toBe(sha);
  expect(runPages).toEqual([1]);
  expect(artifactRuns).toEqual([500]);
  expect(revisionArtifacts).toEqual([50]);
});

test("in-progress runs still mark busy even when created before the cutoff window", () => {
  const now = Date.parse("2026-11-13T12:00:00Z");
  const cutoff = now - 3 * DAY;
  const oldTime = new Date(now - 10 * DAY).toISOString();

  for (const activeRun of [
    {
      id: 201,
      event: "push",
      head_branch: "dev",
      head_sha: "e".repeat(40),
      status: "in_progress",
      run_number: 201,
      run_attempt: 1,
      created_at: oldTime,
    },
    {
      id: 202,
      event: "workflow_dispatch",
      head_branch: "dev",
      head_sha: "f".repeat(40),
      status: "queued",
      run_number: 202,
      run_attempt: 1,
      created_at: oldTime,
    },
  ]) {
    const artifactReads: string[] = [];

    const adapters: PromotionAdapters = {
      git() {
        throw new Error("latestRuns should not call git");
      },
      api(path) {
        if (path.includes("/workflows/"))
          return {
            workflow_runs: [
              {
                id: 200,
                event: "workflow_dispatch",
                head_branch: "dev",
                head_sha: "1".repeat(40),
                status: "completed",
                conclusion: "success",
                run_number: 200,
                run_attempt: 1,
                created_at: oldTime,
              },
              activeRun,
            ],
          };

        if (path.includes("/artifacts?")) {
          artifactReads.push(path);

          return { artifacts: [] };
        }

        throw new Error(`Unexpected GitHub read: ${path}`);
      },
      pages() {
        return [];
      },
      releaseRevision() {
        throw new Error("No artifacts to download");
      },
    };

    const result = latestRuns("fixture/canopy", "dev", adapters, { minCreatedAtMs: cutoff });
    expect(result.busy).toBe(true);
    expect(artifactReads.some((path) => path.includes("/200/artifacts?"))).toBe(false);
  }
});

test("historical closed PRs older than the candidate window stop PR pagination early while capturing history and pending fixes", async () => {
  const betaSha = "a".repeat(40),
    fixSha = "b".repeat(40),
    target = "0".repeat(40);

  const now = Date.parse("2026-11-13T12:00:00Z");
  const betaLandedAt = now - 4 * DAY;
  const fixLandedAt = now - 1 * DAY;
  const betaPublishedAt = new Date(now - 3 * DAY).toISOString();

  const devPrPage1: JsonValue[] = [
    {
      number: 69,
      merged_at: new Date(fixLandedAt).toISOString(),
      updated_at: new Date(fixLandedAt).toISOString(),
      merge_commit_sha: fixSha,
      base: { ref: "dev" },
      body: "Blocks-Promotion: #68",
      labels: [],
    },
    ...Array.from({ length: 99 }, (_, i) => ({
      number: 1000 + i,
      merged_at: null,
      updated_at: new Date(now - 2 * DAY - i * 1000).toISOString(),
      merge_commit_sha: null,
      base: { ref: "dev" },
      body: "",
      labels: [],
    })),
  ];

  const devPrPage2: JsonValue[] = [
    {
      number: 68,
      merged_at: new Date(betaLandedAt).toISOString(),
      updated_at: new Date(betaLandedAt).toISOString(),
      merge_commit_sha: betaSha,
      base: { ref: "dev" },
      body: "",
      labels: [],
    },
    ...Array.from({ length: 99 }, (_, i) => ({
      number: 100 + i,
      merged_at: new Date(now - 20 * DAY - i * 1000).toISOString(),
      updated_at: new Date(now - 20 * DAY - i * 1000).toISOString(),
      merge_commit_sha: (i + 1).toString(16).padStart(40, "1"),
      base: { ref: "dev" },
      body: "",
      labels: [],
    })),
  ];

  const prPagesRequested: { base: string; page: number }[] = [];

  const adapters: PromotionAdapters = {
    git(...args) {
      if (args[0] === "fetch") return "";

      if (args[0] === "merge-base") return target;

      if (args[0] === "rev-list") return args[3] === `${betaSha}..${fixSha}` ? fixSha : betaSha;

      if (args[0] === "rev-parse") {
        if (
          args[1] === "origin/next" ||
          args[1] === "v0.2.0-beta.1^{commit}" ||
          args[1] === "refs/tags/v0.2.0-beta.1^{commit}"
        )
          return betaSha;

        if (args[1] === "origin/dev") return fixSha;

        return target;
      }

      if (args.includes("--format=%ct")) {
        const sha = args.at(-1);

        return String((sha === fixSha ? fixLandedAt : betaLandedAt) / 1000);
      }

      if (args.includes("--format=%B")) {
        const sha = args.at(-1);

        return sha === fixSha ? "fix: repair beta regression" : "feat: beta feature";
      }

      throw new Error(`Unexpected git read: ${args.join(" ")}`);
    },
    api(path, method = "GET") {
      expect(method).toBe("GET");

      if (path.includes("/workflows/"))
        return {
          workflow_runs: [
            {
              id: 700,
              event: "push",
              head_branch: "next",
              head_sha: betaSha,
              status: "completed",
              conclusion: "success",
              run_number: 700,
              run_attempt: 1,
              created_at: betaPublishedAt,
            },
          ],
        };

      throw new Error(`Unexpected GitHub read: ${path}`);
    },
    page(path) {
      const url = new URL(`https://fixture.invalid/${path}`);
      expect(url.searchParams.get("sort")).toBe("updated");
      expect(url.searchParams.get("direction")).toBe("desc");
      const base = url.searchParams.get("base") ?? "";
      const page = Number(url.searchParams.get("page"));
      prPagesRequested.push({ base, page });

      if (base === "next") return [];

      if (base === "dev" && page === 1) return devPrPage1;

      if (base === "dev" && page === 2) return devPrPage2;
      throw new Error(`Should not paginate historical PRs: ${base} page ${page}`);
    },
    pages(path) {
      if (path.includes("/pulls?")) throw new Error("Bounded PR pagination should use page(), not pages()");

      if (path.includes("/releases?"))
        return [
          { tag_name: "v0.1.0", draft: false, prerelease: false },
          {
            tag_name: "v0.2.0-beta.1",
            draft: false,
            prerelease: true,
            published_at: betaPublishedAt,
            assets: [{ name: "manifest.json", updated_at: betaPublishedAt }],
          },
        ];

      return [];
    },
    releaseRevision() {
      throw new Error("Push runs do not need revision artifacts");
    },
  };

  const input = await loadPromotion("fixture/canopy", "next-main", 3 * DAY, adapters, now);
  expect(input.commits[0]?.prs.map((pr) => pr.number)).toEqual([68]);
  expect(input.pendingFixes?.[0]?.prs.map((pr) => pr.number)).toEqual([69]);
  const plan = selectPromotion(input);
  expect(plan.sha).toBe(target);
  expect(plan.holds[0]?.reason).toContain("explicit PR #68");
  expect(prPagesRequested).toEqual([
    { base: "next", page: 1 },
    { base: "dev", page: 1 },
    { base: "dev", page: 2 },
  ]);
});
