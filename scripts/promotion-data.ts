import { isJsonArray, isJsonObject, type JsonValue, type JsonObject } from "@canopy/domain/json";
import { DAY, type PromotionCommit, type PromotionInput, type ReleaseAttempt } from "./promotion-policy.ts";
import { promotionReleaseState } from "./promotion-release-state.ts";
import { firstNightlyAfterRelease, publishedReleaseTags } from "./release-version-policy.mjs";
import { compareTags } from "./version.ts";

export interface PromotionAdapters {
  git: (...args: string[]) => string;
  api: (path: string, method?: string, body?: JsonValue) => JsonValue | undefined;
  pages: (path: string) => JsonValue[];
  /** Optional single-page list read (such as `api`) for endpoints that stop paginating early. */
  page?: (path: string) => JsonValue | undefined;
  releaseRevision: (repo: string, artifactId: number) => { sha: string; branch: string } | undefined;
}

function isString(value: JsonValue | undefined): value is string {
  return typeof value === "string";
}

function isNumber(value: JsonValue | undefined): value is number {
  return typeof value === "number";
}

function object(value: JsonValue | undefined): JsonObject {
  if (!isJsonObject(value)) throw new Error("Invalid GitHub object");

  return value;
}

function string(value: JsonValue | undefined): string {
  if (!isString(value)) throw new Error("Invalid GitHub string");

  return value;
}

function number(value: JsonValue | undefined): number {
  if (!isNumber(value)) throw new Error("Invalid GitHub number");

  return value;
}

function array(value: JsonValue | undefined): readonly JsonValue[] {
  if (!isJsonArray(value)) throw new Error("Invalid GitHub list");

  return value;
}

export function promotionBranches(path: string): ["dev" | "next", "next" | "main"] {
  if (path === "dev-next") return ["dev", "next"];

  if (path === "next-main") return ["next", "main"];
  throw new Error("Choose dev-next or next-main");
}

function parseTimestamp(value: JsonValue | undefined): number | undefined {
  if (!isString(value)) return undefined;
  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function earliestTimestamp(timestamps: readonly number[]): number | undefined {
  let min: number | undefined;

  for (const value of timestamps) {
    if (!Number.isFinite(value)) continue;

    if (min === undefined || value < min) min = value;
  }

  return min;
}

function collectMergedPrs(
  batch: readonly JsonValue[],
  base: string,
  neededShas: ReadonlySet<string>,
  result: Map<string, PromotionCommit["prs"]>,
) {
  for (const value of batch) {
    const pr = object(value);

    // A commit can also appear in unmerged promotion/backmerge PRs; only its actual squash PR counts.
    if (!pr["merged_at"]) continue;
    const sha = string(pr["merge_commit_sha"]);

    if (!neededShas.has(sha) || object(pr["base"])["ref"] !== base) continue;
    const prs = result.get(sha) ?? [];

    prs.push({
      number: number(pr["number"]),
      body: pr["body"] === null ? "" : string(pr["body"]),
      hold: array(pr["labels"]).some((label) => object(label)["name"] === "promotion-hold"),
    });
    result.set(sha, prs);
  }
}

function mergedPrs(
  repo: string,
  source: string,
  adapters: PromotionAdapters,
  neededShas: ReadonlySet<string>,
  minUpdatedAtMs?: number,
) {
  const result = new Map<string, PromotionCommit["prs"]>();

  for (const base of new Set([source, "dev"])) {
    const query = `repos/${repo}/pulls?state=closed&base=${base}&sort=updated&direction=desc&per_page=100`;

    if (!adapters.page) {
      collectMergedPrs(adapters.pages(query), base, neededShas, result);
      continue;
    }

    for (let page = 1; ; page++) {
      const batch = array(adapters.page(`${query}&page=${page}`));
      collectMergedPrs(batch, base, neededShas, result);

      if (batch.length < 100) break;
      const oldest = parseTimestamp(object(batch.at(-1))["updated_at"]);

      if (minUpdatedAtMs !== undefined && oldest !== undefined && oldest < minUpdatedAtMs) break;
    }
  }

  return result;
}

function publishedReleases(
  releases: readonly JsonValue[],
  source: string,
  adapters: PromotionAdapters,
  activeBeta?: PromotionInput["activeBeta"],
) {
  const result = new Map<string, { tag: string; readyAt: number }>();
  const pattern = source === "dev" ? /^v\d+\.\d+\.\d+-nightly\.\d+$/ : /^v\d+\.\d+\.\d+-beta\.\d+$/;

  for (const value of releases) {
    const release = object(value);
    const tag = string(release["tag_name"]);

    if (!pattern.test(tag) || release["draft"] !== false || release["prerelease"] !== true) continue;

    const manifest = array(release["assets"])
      .map(object)
      .find((asset) => asset["name"] === "manifest.json");

    if (!manifest) continue;
    // Resolve the actual (possibly annotated) tag locally, never target_commitish (often just a branch name).
    const sha = adapters.git("rev-parse", `${tag}^{commit}`);
    const readyAt = Math.max(Date.parse(string(release["published_at"])), Date.parse(string(manifest["updated_at"])));

    if (!Number.isFinite(readyAt)) throw new Error(`Invalid publication time for ${tag}`);
    const existing = result.get(sha);

    if (
      !existing ||
      tag === activeBeta?.tag ||
      (existing.tag !== activeBeta?.tag && compareTags(tag, existing.tag) > 0)
    )
      result.set(sha, { tag, readyAt });
  }

  return result;
}

function recoveryRevision(repo: string, run: JsonObject, adapters: PromotionAdapters) {
  // Only trusted release branches can dispatch this workflow. The dispatch ref is not its build revision.
  for (let page = 1; ; page++) {
    const response = object(
      adapters.api(`repos/${repo}/actions/runs/${number(run["id"])}/artifacts?per_page=100&page=${page}`),
    );

    const batch = array(response["artifacts"]);

    for (const value of batch) {
      const artifact = object(value);

      if (artifact["name"] !== "release-revision" || artifact["expired"] !== false) continue;
      const revision = adapters.releaseRevision(repo, number(artifact["id"]));

      if (
        revision &&
        ["dev", "next", "main"].includes(revision.branch) &&
        /^[0-9a-f]{40}$/.test(revision.sha) &&
        revision.sha.length === 40
      )
        return revision;
    }

    if (batch.length < 100) return;
  }
}

export interface LatestRunsOptions {
  minCreatedAtMs?: number;
}

export function latestRuns(repo: string, source: string, adapters: PromotionAdapters, options?: LatestRunsOptions) {
  // Unlike issues/releases, the runs endpoint wraps each page in workflow_runs.
  const runs = new Map<string, JsonObject>();
  const minCreatedAtMs = options?.minCreatedAtMs;
  let busy = false;

  for (let page = 1; ; page++) {
    const response = object(
      adapters.api(
        // Filter locally: GitHub caps filtered run searches at 1,000 results, even with pagination.
        `repos/${repo}/actions/workflows/release.yml/runs?per_page=100&page=${page}`,
      ),
    );

    const batch = array(response["workflow_runs"]);
    let hasActive = false;
    let lastOlderCompleted = false;

    for (const value of batch) {
      const run = object(value);
      const completed = run["status"] === "completed";

      if (!completed) hasActive = true;
      const createdAt = parseTimestamp(run["created_at"]);

      const olderCompleted =
        minCreatedAtMs !== undefined && completed && createdAt !== undefined && createdAt < minCreatedAtMs;

      lastOlderCompleted = olderCompleted;

      if (olderCompleted) continue;

      const dispatch = run["event"] === "workflow_dispatch";
      const trustedDispatch = dispatch && ["dev", "next", "main"].includes(string(run["head_branch"]));
      const revision = trustedDispatch ? recoveryRevision(repo, run, adapters) : undefined;
      const branch = dispatch ? revision?.branch : run["head_branch"];
      const sha = branch === source ? (revision?.sha ?? string(run["head_sha"])) : undefined;

      // A newer dispatch may still be building before it uploads its resolved branch/SHA.
      if (!completed && (sha || (trustedDispatch && !revision))) busy = true;

      if (!sha) continue;
      const previous = runs.get(sha);

      // A later attempt of an older push must not supersede a newer recovery run.
      if (
        !previous ||
        number(run["run_number"]) > number(previous["run_number"]) ||
        (run["run_number"] === previous["run_number"] && number(run["run_attempt"]) > number(previous["run_attempt"]))
      )
        runs.set(sha, run);
    }

    if (batch.length < 100 || (!hasActive && lastOlderCompleted)) break;
  }

  return { runs, busy };
}

export function releaseJobs(repo: string, run: JsonObject, adapters: PromotionAdapters): JsonObject[] {
  return jobsAt(`repos/${repo}/actions/runs/${number(run["id"])}`, adapters);
}

function jobsAt(runPath: string, adapters: PromotionAdapters): JsonObject[] {
  const jobs: JsonObject[] = [];

  for (let page = 1; ; page++) {
    const response = object(adapters.api(`${runPath}/jobs?per_page=100&page=${page}`));

    const batch = array(response["jobs"]);
    jobs.push(...batch.map(object));

    if (batch.length < 100) break;
  }

  return jobs;
}

export function describeFailedRelease(repo: string, run: ReleaseAttempt, adapters: PromotionAdapters): string {
  const path = `${repo}/actions/runs/${run.id}/attempts/${run.attempt}`;
  const attempt = `[Release attempt ${run.attempt}](https://github.com/${path})`;
  const required: string[] = [];
  const optional: string[] = [];

  try {
    for (const job of jobsAt(`repos/${path}`, adapters)) {
      if (job["conclusion"] !== "failure" && job["conclusion"] !== "timed_out") continue;
      const name = string(job["name"]);
      const link = isString(job["html_url"]) ? `[${name}](${job["html_url"]})` : name;

      // Release marks Linux ARM64 desktop jobs experimental, including in historical matrices.
      if (
        /^desktop \(linux-arm64\) \/ (build|package)$/.test(name) ||
        /^desktop(?:-build|-smoke)? \(linux-arm64, [^,]+, true\)$/.test(name)
      )
        optional.push(`Optional job ${link} failed.`);
      else required.push(`Required job ${link} failed.`);
    }
  } catch {
    // Job details only explain the failed run. Keep its decision and link if the jobs API is unavailable.
    return `See ${attempt}. Job details unavailable.`;
  }

  if (!required.length) required.push("No failed required job identified.");

  return [`See ${attempt}.`, ...required, ...optional].join(" ");
}

// Historical Release runs contained these four smoke jobs. New releases, including Intel,
// require the exact revision's Push CI in the Verified CI job.
function successfulLegacySmoke(jobs: JsonObject[]): boolean {
  return ["linux-x64", "linux-arm64", "darwin-arm64", "windows-x64"].every((target) =>
    jobs.some((job) => string(job["name"]).startsWith(`smoke (${target},`) && job["conclusion"] === "success"),
  );
}

const verifiedCi = "Verified CI";

export function releaseCiGate(jobs: JsonObject[]): JsonObject | undefined {
  return (
    jobs.find((job) => job["name"] === verifiedCi) ??
    jobs.find((job) => job["name"] === "checks / Typecheck, tests, builds")
  );
}

function recoveryPublished(repo: string, run: JsonObject, adapters: PromotionAdapters): boolean {
  const jobs = releaseJobs(repo, run, adapters);
  const ci = releaseCiGate(jobs);

  // A reserved tag/artifact alone is not publication. A no-release rerun can be green with skipped jobs.
  return (
    ci?.["conclusion"] === "success" &&
    (ci["name"] === verifiedCi || successfulLegacySmoke(jobs)) &&
    ["release", "publish-desktop"].every((name) =>
      jobs.some((job) => job["name"] === name && job["conclusion"] === "success"),
    )
  );
}

function readCommit(
  sha: string,
  prs: PromotionCommit["prs"],
  adapters: PromotionAdapters,
  previous?: PromotionCommit,
): PromotionCommit {
  return {
    sha,
    landedAt: previous?.landedAt ?? Number(adapters.git("show", "-s", "--format=%ct", sha)) * 1000,
    message: previous?.message ?? adapters.git("show", "-s", "--format=%B", sha),
    prs,
    green: false,
  };
}

function pendingDevFixes(
  sourceSha: string,
  adapters: PromotionAdapters,
  previous: Map<string, PromotionCommit>,
): PromotionCommit[] {
  const devSha = adapters.git("rev-parse", "origin/dev");

  return adapters
    .git("rev-list", "--first-parent", "--reverse", `${sourceSha}..${devSha}`)
    .split("\n")
    .filter(Boolean)
    .map((sha) => readCommit(sha, [], adapters, previous.get(sha)));
}

export function promotionBlockers(repo: string, adapters: Pick<PromotionAdapters, "pages">): number[] {
  return adapters
    .pages(`repos/${repo}/issues?state=open&labels=release-blocker&per_page=100`)
    .map(object)
    .filter((issue) => !issue["pull_request"])
    .map((issue) => number(issue["number"]));
}

export async function loadPromotion(
  repo: string,
  path: PromotionInput["path"],
  soakMs: number,
  adapters: PromotionAdapters,
  now = Date.now(),
  previousInput?: PromotionInput,
): Promise<PromotionInput> {
  const [source, target] = promotionBranches(path);
  const sourceSha = adapters.git("rev-parse", `origin/${source}`);
  const targetSha = adapters.git("rev-parse", `origin/${target}`);
  const releaseRecords = adapters.pages(`repos/${repo}/releases?per_page=100`);
  const publicReleaseTags = publishedReleaseTags(releaseRecords);
  const releaseState = await promotionReleaseState(path, sourceSha, targetSha, publicReleaseTags, adapters.git);
  const floor = path === "dev-next" ? firstNightlyAfterRelease(publicReleaseTags) : undefined;

  const input: PromotionInput = {
    path,
    target: targetSha,
    commits: [],
    now,
    soakMs,
    paused: false,
    blockers: promotionBlockers(repo, adapters),
    publicReleaseTags,
    ...(floor && { nightlyFloor: `v${floor}` }),
    ...releaseState,
  };

  if (input.releaseBlock) return input;
  adapters.git("merge-base", "--is-ancestor", targetSha, sourceSha);

  const history = adapters
    .git("rev-list", "--first-parent", "--reverse", `${targetSha}..${sourceSha}`)
    .split("\n")
    .filter(Boolean);

  if (!history.length) return input;
  const releases = publishedReleases(releaseRecords, source, adapters, input.activeBeta);

  const previous = new Map(
    [...(previousInput?.commits ?? []), ...(previousInput?.pendingFixes ?? [])].map((commit) => [commit.sha, commit]),
  );

  const commits = history.map((sha) => readCommit(sha, [], adapters, previous.get(sha)));
  const pendingFixes = path === "next-main" ? pendingDevFixes(sourceSha, adapters, previous) : undefined;
  const neededShas = new Set([...history, ...(pendingFixes?.map((commit) => commit.sha) ?? [])]);

  const activeBetaAt =
    path === "next-main" && input.activeBeta && !commits.some((commit) => commit.sha === input.activeBeta?.sha)
      ? Number(adapters.git("show", "-s", "--format=%ct", input.activeBeta.sha)) * 1000
      : undefined;

  const runEarliest = earliestTimestamp([
    ...commits.map((commit) => commit.landedAt),
    ...(activeBetaAt !== undefined ? [activeBetaAt] : []),
  ]);

  const prEarliest = earliestTimestamp([
    ...commits.map((commit) => commit.landedAt),
    ...(pendingFixes?.map((commit) => commit.landedAt) ?? []),
  ]);

  const prs = mergedPrs(repo, source, adapters, neededShas, prEarliest !== undefined ? prEarliest - DAY : undefined);

  const { runs } = latestRuns(
    repo,
    source,
    adapters,
    runEarliest !== undefined ? { minCreatedAtMs: runEarliest - DAY } : undefined,
  );

  if (path === "next-main" && input.activeBeta) {
    const run = runs.get(input.activeBeta.sha);

    if (run?.["status"] === "completed" && run["conclusion"] === "failure")
      input.activeBeta.failedRelease = { id: number(run["id"]), attempt: number(run["run_attempt"]) };
  }

  // A stable hotfix can be target via a merge's second parent after Back-merge.
  // Older first-parent commits are still dependencies, but cannot themselves be promoted over that hotfix.
  const minimumIndex = history.findIndex((sha) => adapters.git("merge-base", targetSha, sha) === targetSha);

  for (const commit of commits) {
    const latest = runs.get(commit.sha);
    const release = releases.get(commit.sha);
    commit.prs = prs.get(commit.sha) ?? [];

    if (latest?.["event"] === "workflow_dispatch")
      commit.recoveryRun = `https://github.com/${repo}/actions/runs/${number(latest["id"])}/attempts/${number(latest["run_attempt"])}`;

    let green: boolean | undefined;
    // The policy reads this only for a possible candidate; excluded untagged commits need no jobs API calls.
    Object.defineProperty(commit, "green", {
      enumerable: true,
      get: () =>
        (green ??=
          latest?.["status"] === "completed" &&
          latest["conclusion"] === "success" &&
          (latest["event"] === "workflow_dispatch"
            ? !!release && recoveryPublished(repo, latest, adapters)
            : !!release || successfulLegacySmoke(releaseJobs(repo, latest, adapters)))),
    });

    if (release) commit.release = release;
  }

  input.commits = commits;
  input.minimumIndex = Math.max(0, minimumIndex);

  if (pendingFixes) {
    for (const commit of pendingFixes) commit.prs = prs.get(commit.sha) ?? [];
    input.pendingFixes = pendingFixes;
  }

  return input;
}

export function promotionIssues(repo: string, adapters: PromotionAdapters) {
  return adapters
    .pages(`repos/${repo}/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100`)
    .map(object)
    .filter((issue) => !issue["pull_request"])
    .map((issue) => ({
      number: number(issue["number"]),
      title: string(issue["title"]),
      body: issue["body"] ? string(issue["body"]) : "",
    }));
}

export function createdIssueNumber(value: JsonValue | undefined): number {
  return number(object(value)["number"]);
}
