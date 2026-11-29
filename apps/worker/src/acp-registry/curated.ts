import { parsePiAcpVersion, validAcpVersion } from "@canopy/domain/acp-agent-versions";
import { z } from "zod";
import { downloadBytes, RegistryHttpError, type RegistryDownload } from "./download.ts";
import {
  RegistryError,
  registryVersion,
  type Distribution,
  type RegistryEntry,
  type RegistryHost,
} from "./manifest.ts";

export const curatedAcpIds: readonly string[] = ["pi", "oh-my-pi", "vercel-fx"];
export const piAdapter = "@openma/pi-acp";
export const piEngine = "@earendil-works/pi-coding-agent";

type Source = { entry: RegistryEntry; dist: Distribution };

async function readText(open: RegistryDownload, url: string, limit: number, signal: AbortSignal) {
  const chunks: Uint8Array[] = [];

  for await (const bytes of downloadBytes(open, url, limit, signal)) chunks.push(bytes);
  signal.throwIfAborted();

  return Buffer.concat(chunks).toString("utf8");
}

const adapterPackage = z.object({
  name: z.literal(piAdapter),
  version: registryVersion,
  deprecated: z.string().optional(),
  peerDependencies: z.object({ [piEngine]: z.string().min(1).max(256) }),
});

const engineIndex = z.object({
  name: z.literal(piEngine),
  "dist-tags": z.object({ latest: z.string() }),
  versions: z.record(
    z.string(),
    z.object({ name: z.literal(piEngine), version: z.string(), deprecated: z.string().optional() }),
  ),
});

export async function resolvePi(open: RegistryDownload, signal: AbortSignal): Promise<Source> {
  const npm = "https://registry.npmjs.org/";

  const [adapterData, engineData] = await Promise.all([
    readText(open, npm + "@openma%2fpi-acp/latest", 128 * 1024, signal),
    readText(open, npm + "@earendil-works%2fpi-coding-agent", 4 * 1024 ** 2, signal),
  ]);

  const adapter = adapterPackage.parse(JSON.parse(adapterData));
  const index = engineIndex.parse(JSON.parse(engineData));
  const range = adapter.peerDependencies[piEngine];

  const compatible = Object.entries(index.versions)
    .filter(
      ([version, pkg]) =>
        version === pkg.version &&
        !pkg.deprecated &&
        registryVersion.safeParse(version).success &&
        Bun.semver.satisfies(version, range),
    )
    .map(([version]) => version);

  const latest = index["dist-tags"].latest;
  const engine = compatible.includes(latest) ? latest : compatible.sort(Bun.semver.order).at(-1);
  const version = `${adapter.version}+pi.${engine}`;
  const pair = parsePiAcpVersion(version);

  if (adapter.deprecated || !pair)
    throw new RegistryError("OpenMA has no supported release with a compatible Pi engine.");

  return {
    entry: {
      id: "pi",
      name: "Pi",
      version,
      description: "Pi coding agent with the OpenMA ACP adapter. Canopy installs both packages from npm.",
    },
    dist: { kind: "pi", ...pair, args: [], env: [] },
  };
}

async function latestTag(open: RegistryDownload, releases: string, signal: AbortSignal) {
  const page = await open(releases + "/latest", signal);

  try {
    signal.throwIfAborted();
    const prefix = releases + "/tag/v";

    if (page.status !== 200 || !page.finalUrl?.startsWith(prefix))
      throw new RegistryError("The publisher redirected outside its release tags.");

    return page.finalUrl.slice(prefix.length);
  } finally {
    page.close();
  }
}

function assetDigest(checksums: string, filename: string) {
  const matches = checksums
    .split(/\r?\n/)
    .map((line) => /^([a-f0-9]{64}) [ *](.+)$/i.exec(line))
    .filter((match) => match?.[2] === filename);

  const hash = matches[0]?.[1];

  if (matches.length !== 1 || !hash)
    throw new RegistryError("The publisher did not provide a unique SHA-256 for this release asset.");

  return hash.toLowerCase();
}

export async function releaseBinary(
  id: "oh-my-pi" | "vercel-fx",
  target: string,
  open: RegistryDownload,
  signal: AbortSignal,
  pin?: string,
): Promise<{ entry: RegistryEntry; dist: Extract<Distribution, { kind: "binary" }> } | undefined> {
  const platform = /^(darwin|linux|windows)-(aarch64|x86_64)(-musl)?$/.exec(target);

  if (!platform) return undefined;
  const [, os, arch, musl] = platform;
  const omp = id === "oh-my-pi";

  if ((musl && os !== "linux") || (!omp && os === "windows")) return undefined;
  const repo = omp ? "can1357/oh-my-pi" : "vercel-labs/fx";
  const cmd = omp ? (os === "windows" ? "omp.exe" : "omp") : "fx";

  const assetName = omp
    ? `omp-${os}${musl ?? ""}-${arch === "aarch64" ? "arm64" : "x64"}${os === "windows" ? ".exe" : ""}`
    : `fx-${os === "darwin" ? "macos" : os}-${arch}.tar.gz`;

  const releases = `https://github.com/${repo}/releases`;
  const version = pin ?? (await latestTag(open, releases, signal));

  if (!registryVersion.safeParse(version).success || !validAcpVersion(id, version))
    throw new RegistryError("The publisher release must use an exact stable version.");
  const root = `${releases}/download/v${version}`;
  const archive = `${root}/${assetName}`;

  const checksums = await readText(
    open,
    `${root}/${omp ? "SHA256SUMS.txt" : assetName + ".sha256"}`,
    128 * 1024,
    signal,
  ).catch((error) => {
    if (error instanceof RegistryHttpError && error.status === 404) return undefined;
    throw error;
  });

  if (checksums === undefined) return undefined;

  const sha256 = assetDigest(checksums, assetName);

  return {
    entry: {
      id,
      name: omp ? "Oh My Pi" : "Vercel fx",
      version,
      description: omp
        ? "Oh My Pi with native ACP, from the publisher’s GitHub releases."
        : "Vercel’s fx coding agent with native ACP, from the publisher’s GitHub releases.",
    },
    dist: {
      kind: "binary",
      cmd,
      archive,
      sha256,
      format: omp ? "raw" : "tgz",
      args: omp ? ["acp"] : ["acp", "--permission-mode", "ask"],
      env: omp ? [] : [{ name: "FX_AUTO_UPGRADE", value: "0" }],
      ...(omp && { manager: "oh-my-pi" }),
    },
  };
}

/** Curated sources use publisher-owned release metadata and fixed, platform-specific commands. */
export async function resolveCuratedAcp(
  id: string,
  host: RegistryHost,
  open: RegistryDownload,
  signal: AbortSignal,
): Promise<Source | undefined> {
  if (id === "pi" && host.npm) return resolvePi(open, signal);

  if ((id === "oh-my-pi" || id === "vercel-fx") && host.target) return releaseBinary(id, host.target, open, signal);

  return undefined;
}
