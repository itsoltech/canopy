import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { isJsonObject } from "@canopy/domain/json";
import { promotionBlockers } from "./promotion-data.ts";
import { api, git, pages, repository } from "./release-github.ts";
import {
  directStablePromotion,
  latestNightlyTag,
  publishedReleaseTags,
  stableVersionForNightly,
} from "./release-version-policy.mjs";

const repo = repository();
const dryRun = process.env["DRY_RUN"] !== "false";
const { sha, tag, nightlyTag } = directStablePromotion;
const ref = "refs/heads/main";

git("fetch", "--quiet", "--tags", "origin", "dev", "main");

const target = git("rev-parse", "origin/main");

git("merge-base", "--is-ancestor", target, sha);

git("merge-base", "--is-ancestor", sha, "origin/dev");

// Verify the run that published the pinned nightly. The stable workflow checks Push CI again.
const run = api(`repos/${repo}/actions/runs/53177280674`);

if (
  !isJsonObject(run) ||
  run["path"] !== ".github/workflows/release.yml" ||
  run["event"] !== "workflow_dispatch" ||
  run["head_branch"] !== "dev" ||
  run["head_sha"] !== sha ||
  run["conclusion"] !== "success"
)
  throw new Error(`The Release run for ${nightlyTag} did not pass`);

execFileSync("bash", [".github/scripts/verify-push-ci.sh"], {
  env: { ...process.env, EXPECTED_SHA: sha, RELEASE_BRANCH: "main" },
  stdio: "inherit",
});

const releases = pages(`repos/${repo}/releases?per_page=100`);
const exactTags = git("tag", "--points-at", sha).split("\n");

if (latestNightlyTag(publishedReleaseTags(releases)) !== nightlyTag)
  throw new Error(`${nightlyTag} is no longer the latest public nightly`);

if (!stableVersionForNightly(releases, exactTags, sha)) throw new Error(`Cannot promote ${nightlyTag} to ${tag}`);

const blockers = promotionBlockers(repo, { pages });

if (blockers.length) throw new Error(`Open release blockers: ${blockers.join(", ")}`);

if (git("ls-remote", "--refs", "origin", ref) !== `${target}\t${ref}`)
  throw new Error("Main moved during verification; rerun Promote");

if (!dryRun && target !== sha) git("push", "origin", `${sha}:${ref}`);

const summary = `${dryRun ? "Dry run" : "Verified"}: ${nightlyTag} (${sha}) → ${tag}.\n`;

console.log(summary);

const summaryPath = process.env["GITHUB_STEP_SUMMARY"];

if (summaryPath) appendFileSync(summaryPath, summary);
