/**
 * Stages assets on a draft. --publish requires every supported desktop feed and installer, verifies the
 * uploaded bytes, then makes the release visible. Published releases are immutable on job reruns.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { api, git, pages, repository, transientGitHubError } from "./release-github.ts";
import { NIGHTLY_DESKTOP_FEED, resolveVersion } from "./version.ts";
import { limitReleaseBody } from "./release-body.mjs";
import { githubDraft } from "./release-draft.mjs";
import { requireBetaPublication, requireNightlyPublication, requireStableSource } from "./release-publication.ts";

const GENERATED = ["checksums.txt", "manifest.json"];
const UPLOAD_RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000];

export interface UploadedAsset {
  id: number;
  name: string;
  size: number;
  state: string;
  digest: string | null;
}

export interface Release {
  id: number;
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
}

function isAsset<T>(value: T): value is T & UploadedAsset {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "number" &&
    "name" in value &&
    typeof value.name === "string" &&
    "size" in value &&
    typeof value.size === "number" &&
    "state" in value &&
    typeof value.state === "string" &&
    "digest" in value &&
    (value.digest === null || typeof value.digest === "string")
  );
}

function isRelease<T>(value: T): value is T & Release {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "number" &&
    "tag_name" in value &&
    typeof value.tag_name === "string" &&
    "draft" in value &&
    typeof value.draft === "boolean" &&
    "prerelease" in value &&
    typeof value.prerelease === "boolean"
  );
}

export interface ReleaseUploadOptions {
  repo: string;
  tag: string;
  version: string;
  channel: string;
  sha: string;
  publish: boolean;
  macIntel: boolean;
}

export interface ReleaseUploadAdapters {
  find: (repo: string, tag: string) => Release | undefined;
  create: (options: ReleaseUploadOptions) => void;
  assets: (repo: string, id: number) => UploadedAsset[];
  deleteAsset: (repo: string, id: number) => void;
  upload: (repo: string, id: number, path: string) => void;
  requireStableSource: (repo: string, tag: string, sha: string) => void;
  requireBetaPublication: (repo: string, tag: string) => void;
  requireNightlyPublication: (repo: string, tag: string, sha: string) => void;
  publish: (repo: string, id: number, stable: boolean) => void;
  sleep?: (ms: number) => Promise<void> | void;
  retryDelaysMs?: readonly number[];
}

const github: ReleaseUploadAdapters = {
  requireStableSource,
  requireBetaPublication,
  requireNightlyPublication,
  find: (repo, tag) => {
    // The tag endpoint does not reliably find drafts. Authenticated listing includes them.
    const releases = pages(`repos/${repo}/releases?per_page=100`);

    if (!releases.every(isRelease)) throw new Error("Invalid GitHub releases response");

    return releases.find((release) => release.tag_name === tag);
  },
  create: ({ repo, tag, version, channel, sha }) => {
    const notes = execFileSync(
      "gh",
      ["api", `repos/${repo}/releases/generate-notes`, "--method", "POST", "-f", `tag_name=${tag}`, "--jq", ".body"],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );

    githubDraft(
      {
        tag_name: tag,
        target_commitish: sha,
        name: `Canopy ${version}`,
        body: notes,
        draft: true,
        make_latest: "false",
        prerelease: channel !== "stable",
      },
      repo,
    );
  },
  assets: (repo, id) => {
    const assets = pages(`repos/${repo}/releases/${id}/assets?per_page=100`);

    if (!assets.every(isAsset)) throw new Error("Invalid GitHub assets response");

    return assets;
  },
  deleteAsset: (repo, id) => {
    execFileSync("gh", ["api", `repos/${repo}/releases/assets/${id}`, "--method", "DELETE"], { stdio: "inherit" });
  },
  upload: (repo, id, path) => {
    // The draft has already been resolved through REST. GitHub CLI's release upload
    // would look it up again by tag through endpoints that can miss drafts.
    const name = encodeURIComponent(basename(path));
    const endpoint = `https://uploads.github.com/repos/${repo}/releases/${id}/assets?name=${name}`;

    execFileSync(
      "gh",
      [
        "api",
        endpoint,
        "--hostname",
        "github.com",
        "--method",
        "POST",
        "--header",
        "Content-Type: application/octet-stream",
        "--header",
        `Content-Length: ${statSync(path).size}`,
        "--input",
        path,
        "--silent",
      ],
      { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" },
    );
  },
  publish: (repo, id, stable) => {
    const notes = execFileSync("gh", ["api", `repos/${repo}/releases/${id}`, "--jq", '.body // ""'], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });

    api(`repos/${repo}/releases/${id}`, "PATCH", {
      draft: false,
      make_latest: stable ? "legacy" : "false",
      body: limitReleaseBody(notes, `https://github.com/${repo}/releases`),
    });
  },
};

/** Missing required targets must leave the entire release hidden, including gateway/worker updates. */
function requireComplete(names: readonly string[], { version, channel, macIntel }: ReleaseUploadOptions): void {
  const required = [...GENERATED];
  const macTargets = macIntel ? ["darwin-arm64", "darwin-x64"] : ["darwin-arm64"];

  for (const target of ["linux-x64", "linux-arm64", ...macTargets, "windows-x64"]) {
    for (const app of ["gateway", "worker"])
      required.push(`canopy-${app}-${target}${target.startsWith("windows") ? ".exe" : ""}`);
  }

  const installers = [
    "linux-x64.AppImage",
    "linux-x64.deb",
    ...macTargets.flatMap((target) => ["dmg", "zip", "dmg.blockmap", "zip.blockmap"].map((ext) => `${target}.${ext}`)),
    "windows-x64.exe",
    "windows-x64.exe.blockmap",
  ];

  const suffixes = ["", "-mac", "-linux"];

  // The experimental target is optional, but if present it must also be installable.
  if (names.some((name) => name.startsWith(`Canopy-${version}-linux-arm64.`))) {
    installers.push("linux-arm64.AppImage", "linux-arm64.deb");
    suffixes.push("-linux-arm64");
  }

  required.push(...installers.map((name) => `Canopy-${version}-${name}`));

  const channels = channel === "stable" ? ["latest", "beta"] : [channel];

  for (const feed of channels) for (const suffix of suffixes) required.push(`${feed}${suffix}.yml`);
  const missing = required.filter((name) => !names.includes(name));

  if (missing.length) throw new Error(`Release is incomplete: ${missing.join(", ")}`);
}

async function localAssets(directory: string, names: readonly string[]): Promise<Omit<UploadedAsset, "id">[]> {
  return Promise.all(
    names.map(async (name) => {
      const path = join(directory, name);
      const hash = createHash("sha256");

      for await (const chunk of Bun.file(path).stream()) hash.update(chunk);

      return { name, size: statSync(path).size, state: "uploaded", digest: `sha256:${hash.digest("hex")}` };
    }),
  );
}

function matches(expected: Omit<UploadedAsset, "id">, actual: UploadedAsset | undefined): boolean {
  return actual?.state === "uploaded" && actual.size === expected.size && actual.digest === expected.digest;
}

async function uploadDraftAsset(
  adapters: ReleaseUploadAdapters,
  repo: string,
  releaseId: number,
  directory: string,
  asset: Omit<UploadedAsset, "id">,
  previous: UploadedAsset | undefined,
): Promise<void> {
  const path = join(directory, asset.name);

  for (let attempt = 0; ; attempt++) {
    if (previous) adapters.deleteAsset(repo, previous.id);

    try {
      adapters.upload(repo, releaseId, path);

      return;
    } catch (error) {
      const retryDelays = adapters.retryDelaysMs ?? UPLOAD_RETRY_DELAYS_MS;
      const delay = retryDelays[attempt];

      if (delay === undefined || !(error instanceof Error) || !transientGitHubError(error)) throw error;
      console.warn(`GitHub upload interrupted for ${asset.name}; checking the draft in ${delay / 1000} s`);
      await (adapters.sleep ?? Bun.sleep)(delay);
      previous = adapters.assets(repo, releaseId).find((current) => current.name === asset.name);

      if (matches(asset, previous)) return;
    }
  }
}

export async function uploadRelease(
  directory: string,
  options: ReleaseUploadOptions,
  adapters: ReleaseUploadAdapters = github,
): Promise<void> {
  const { repo, tag, channel, version, sha } = options;
  const info = resolveVersion({ tag, commit: sha });

  if (tag !== `v${version}` || info.channel !== channel) throw new Error("Release version/channel must match tag");

  const names = readdirSync(directory)
    .filter((name) => statSync(join(directory, name)).isFile())
    .sort();

  for (const name of GENERATED)
    if (!existsSync(join(directory, name)))
      throw new Error(`${name} is missing; run scripts/release-manifest.ts first`);

  if (options.publish) requireComplete(names, options);

  if (channel !== "nightly" && names.some((name) => NIGHTLY_DESKTOP_FEED.test(name)))
    throw new Error("Only nightly releases can publish nightly feeds");
  let release = adapters.find(repo, tag);

  if (!release) {
    adapters.create(options);
    release = adapters.find(repo, tag);
  }

  if (!release || release.tag_name !== tag || release.prerelease !== (channel !== "stable"))
    throw new Error(`Release ${tag} is missing or has the wrong prerelease flag`);

  if (!release.draft) {
    // A lost publish response or a later job failure must never replace assets on a visible release.
    console.info(`${tag} is already published; leaving all assets unchanged`);

    return;
  }

  const expected = await localAssets(directory, names);
  const uploaded = new Map(adapters.assets(repo, release.id).map((asset) => [asset.name, asset]));

  // A resumed unsigned publication must not expose the signature of an earlier draft manifest.
  const staleSignature = !names.includes("manifest.json.sig") && uploaded.get("manifest.json.sig");

  if (staleSignature) adapters.deleteAsset(repo, staleSignature.id);

  if (options.publish && channel !== "nightly") {
    for (const asset of uploaded.values())
      if (NIGHTLY_DESKTOP_FEED.test(asset.name)) adapters.deleteAsset(repo, asset.id);
  }

  const pending = expected.filter((asset) => !matches(asset, uploaded.get(asset.name)));

  for (const group of [
    pending.filter((asset) => !asset.name.endsWith(".yml") && !GENERATED.includes(asset.name)),
    pending.filter((asset) => asset.name.endsWith(".yml")),
    ...GENERATED.map((name) => pending.filter((asset) => asset.name === name)),
  ]) {
    for (const asset of group)
      await uploadDraftAsset(adapters, repo, release.id, directory, asset, uploaded.get(asset.name));
  }

  const verified = adapters.assets(repo, release.id);

  if (!names.includes("manifest.json.sig") && verified.some((asset) => asset.name === "manifest.json.sig"))
    throw new Error("A stale release manifest signature is still present on this draft");

  if (options.publish && channel !== "nightly" && verified.some((asset) => NIGHTLY_DESKTOP_FEED.test(asset.name)))
    throw new Error("A nightly feed is still present on this draft");

  for (const asset of expected)
    if (
      !matches(
        asset,
        verified.find((other) => other.name === asset.name),
      )
    )
      throw new Error(`Uploaded asset failed verification: ${asset.name}`);

  // The only visibility change. All files, including channel aliases and manifest.json, already exist.
  if (options.publish) {
    if (channel === "stable") adapters.requireStableSource(repo, tag, sha);

    if (channel === "beta") adapters.requireBetaPublication(repo, tag);

    if (channel === "nightly") adapters.requireNightlyPublication(repo, tag, sha);
    adapters.publish(repo, release.id, channel === "stable");
  }

  console.info(`${tag}: ${expected.length} assets verified; ${options.publish ? "published" : "draft"}`);
}

if (import.meta.main) {
  const [directory, flag] = process.argv.slice(2);
  const tag = process.env["CANOPY_RELEASE_TAG"];
  const version = process.env["CANOPY_VERSION"];
  const channel = process.env["CANOPY_CHANNEL"];
  const sha = process.env["GITHUB_SHA"];

  if (!directory || !tag || !version || !channel || !sha || (flag && flag !== "--publish"))
    throw new Error(
      "Usage: CANOPY_RELEASE_TAG=… CANOPY_VERSION=… CANOPY_CHANNEL=… GITHUB_SHA=… bun scripts/release-upload.ts <assets dir> [--publish]",
    );
  git("fetch", "--quiet", "--no-tags", "origin", `+refs/tags/${tag}:refs/tags/${tag}`);

  if (git("rev-parse", `${tag}^{commit}`) !== sha) throw new Error(`${tag} does not point at ${sha}`);
  await uploadRelease(resolve(directory), {
    repo: repository(),
    tag,
    version,
    channel,
    sha,
    publish: flag === "--publish",
    macIntel: process.env["CANOPY_RELEASE_MAC_INTEL"] !== "false",
  });
}
