import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { Schema } from "effect";
import type { JsonValue } from "@canopy/domain/json";
import { pages, repository } from "./release-github.ts";
import { compareTags } from "./version.ts";

const Release = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  published_at: Schema.NullOr(Schema.String),
  assets: Schema.Array(Schema.Struct({ name: Schema.String, state: Schema.String })),
});

const nightlyTag = /^v\d+\.\d+\.\d+-nightly\.\d+$/;
const requiredAssets = ["manifest.json", "checksums.txt", "nightly.yml", "nightly-mac.yml", "nightly-linux.yml"];
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });

export function nightlyReleaseScope(sha: string, releases: readonly JsonValue[], readGit = git) {
  const reachable = new Set(readGit("tag", "--merged", sha, "--list", "v*-nightly.*").split("\n"));

  const baseline = Schema.decodeUnknownSync(Schema.Array(Release))(releases)
    .filter((release) => {
      const { tag_name: tag, draft, prerelease, published_at: published } = release;

      if (draft || !prerelease || !published || !nightlyTag.test(tag) || !reachable.has(tag)) return false;
      const uploaded = new Set(release.assets.filter(({ state }) => state === "uploaded").map(({ name }) => name));

      return requiredAssets.every((name) => uploaded.has(name));
    })
    .map(({ tag_name: tag }) => tag)
    .sort(compareTags)
    .at(-1);

  if (!baseline) return "full";

  // Compare trees and keep both paths of a rename so a move out of shared code still requires a full release.
  const paths = readGit("diff", "--name-only", "--no-renames", "-z", `refs/tags/${baseline}`, sha, "--")
    .split("\0")
    .filter(Boolean);

  const mobile = (path: string) => path.startsWith("apps/mobile/");

  return paths.some(mobile) && paths.every((path) => mobile(path) || path === "docs/mobile.md")
    ? "mobile-only"
    : "full";
}

if (import.meta.main) {
  const { EXPECTED_SHA: sha, GITHUB_OUTPUT: output } = process.env;

  if (!sha || !/^[0-9a-f]{40}$/.test(sha) || !output) throw new Error("Expected a pinned SHA and GITHUB_OUTPUT");
  const scope = nightlyReleaseScope(sha, pages(`repos/${repository()}/releases?per_page=100`));

  console.log(`Nightly release scope: ${scope}`);
  appendFileSync(output, `scope=${scope}\n`);
}
