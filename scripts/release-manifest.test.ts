import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mergeDesktopUpdates } from "../apps/desktop/scripts/merge-update-metadata.ts";
import { newestRelease } from "../apps/desktop/src/update-releases.ts";
import { releaseManifest, writeReleaseFiles } from "./release-manifest.ts";
import { resolveVersion } from "./version.ts";

const root = resolve(import.meta.dir, "..");
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const dir of temporaryDirectories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("both publication stages sign the bytes written, exclude generated metadata and support unsigned reruns", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-manifest-signing-"));
  const file = (name: string) => join(directory, name);
  const env = { CANOPY_RELEASE_TAG: "v1.2.3", CANOPY_VERSION: "1.2.3", GITHUB_SHA: "abc123" };
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");

  const signing = {
    ...env,
    CANOPY_RELEASE_SIGNING_KEY_ID: "publisher",
    CANOPY_RELEASE_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };

  try {
    for (const [asset, key] of [
      ["canopy-worker-linux-x64", signing.CANOPY_RELEASE_SIGNING_KEY],
      ["Canopy-1.2.3-darwin-arm64.zip", Buffer.from(signing.CANOPY_RELEASE_SIGNING_KEY).toString("base64")],
    ] as const) {
      await writeFile(file(asset), "fixture");
      const manifest = await writeReleaseFiles(directory, { ...signing, CANOPY_RELEASE_SIGNING_KEY: key });
      const envelope = JSON.parse(await readFile(file("manifest.json.sig"), "utf8"));
      expect(envelope).toMatchObject({ schema: 1, algorithm: "ed25519", key_id: "publisher" });

      const signed = Buffer.concat([
        Buffer.from("canopy-release-manifest-v1\n"),
        await readFile(file("manifest.json")),
      ]);

      expect(verify(null, signed, publicKey, Buffer.from(envelope.signature, "base64"))).toBe(true);
      expect(manifest.assets.map((a) => a.name)).toContain(asset);
      expect(manifest.assets.map((a) => a.name)).not.toContain("manifest.json.sig");
      expect(await readFile(file("checksums.txt"), "utf8")).not.toContain("manifest.json.sig");
    }

    await writeReleaseFiles(directory, env);
    expect(await Bun.file(file("manifest.json.sig")).exists()).toBe(false);
    await expect(writeReleaseFiles(directory, { ...env, CANOPY_RELEASE_SIGNING_KEY_ID: "publisher" })).rejects.toThrow(
      "Set both",
    );
    await expect(
      writeReleaseFiles(directory, { ...signing, CANOPY_RELEASE_SIGNING_KEY: "malformed fixture" }),
    ).rejects.toThrow(/^Could not sign the release manifest with the configured Ed25519 PEM key$/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("release versions assign Docker aliases exclusively to their channel", () => {
  const commit = "abc123456789";
  expect(resolveVersion({ commit, tag: "v0.1.0" }).dockerTags).toEqual(["v0.1.0", "v0.1", "v0", "latest", "stable"]);
  expect(resolveVersion({ commit, tag: "v0.2.0-beta.1" }).dockerTags).toEqual(["v0.2.0-beta.1", "beta"]);
  expect(resolveVersion({ commit, tag: "v0.2.0-nightly.1" }).dockerTags).toEqual(["v0.2.0-nightly.1", "nightly"]);
  expect(resolveVersion({ commit }).dockerTags).toEqual([]);
});

test("manifest preserves the exact version/channel and rejects contradictory release metadata", async () => {
  const directory = mkdtempSync(join(tmpdir(), "canopy-release-manifest-unit-"));
  temporaryDirectories.push(directory);
  writeFileSync(join(directory, "canopy-worker-linux-x64"), "fixture binary");

  const env = {
    GITHUB_SHA: "abc123456789",
    CANOPY_VERSION: "0.2.0-beta.1",
    CANOPY_RELEASE_TAG: "v0.2.0-beta.1",
    CANOPY_CHANNEL: "beta",
  };

  const manifest = await releaseManifest(directory, env);
  expect(manifest.version).toBe("0.2.0-beta.1");
  expect(manifest.channel).toBe("beta");
  expect(manifest.assets[0]?.url).toContain("/v0.2.0-beta.1/canopy-worker-linux-x64");
  writeFileSync(join(directory, "beta-mac.yml"), "desktop feed");
  writeFileSync(join(directory, "Canopy-0.2.0-beta.1-darwin-arm64.zip.blockmap"), "desktop blockmap");
  expect((await releaseManifest(directory, env)).assets).toEqual(manifest.assets);
  writeFileSync(join(directory, "nightly-mac.yml"), "wrong channel");
  await expect(releaseManifest(directory, env)).rejects.toThrow("Not a release asset");
  await expect(releaseManifest(directory, { ...env, CANOPY_CHANNEL: "stable" })).rejects.toThrow("must match");
});

test("publication reads the protocol constants from the release SHA instead of its tooling checkout", () => {
  const cwd = mkdtempSync(join(tmpdir(), "canopy-release-protocol-unit-"));
  temporaryDirectories.push(cwd);

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  git("init", "--initial-branch=main");
  git("config", "user.name", "Release fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "core.hooksPath", "/dev/null");
  git("config", "commit.gpgSign", "false");

  const directory = join(cwd, "assets");
  const protocolPath = join(cwd, "packages/domain/src/release");
  const protocolFile = join(protocolPath, "protocol.ts");
  mkdirSync(directory);
  mkdirSync(protocolPath, { recursive: true });
  mkdirSync(join(cwd, "scripts"));

  const verifier = "packages/updater/src/manifest-signature.ts";
  mkdirSync(join(cwd, "packages/updater/src"), { recursive: true });
  copyFileSync(join(root, verifier), join(cwd, verifier));

  for (const name of ["release-manifest.ts", "version.ts"])
    copyFileSync(join(root, "scripts", name), join(cwd, "scripts", name));
  writeFileSync(protocolFile, "export const WORKER_LINK_PROTOCOL = 4;\nexport const UPDATE_PROTOCOL = 1;\n");
  git("add", ".");
  git("commit", "-m", "chore: fixture for released protocol");
  const sha = git("rev-parse", "HEAD");
  writeFileSync(protocolFile, "export const WORKER_LINK_PROTOCOL = 5;\nexport const UPDATE_PROTOCOL = 1;\n");

  const child = Bun.spawnSync([process.execPath, "scripts/release-manifest.ts", directory], {
    cwd,
    env: {
      ...Bun.env,
      GITHUB_SHA: sha,
      GITHUB_REF_TYPE: "branch",
      CANOPY_VERSION: "0.2.0",
      CANOPY_RELEASE_TAG: "v0.2.0",
      CANOPY_CHANNEL: "stable",
      CANOPY_PROTOCOL_REVISION: sha,
    },
  });

  expect(child.exitCode).toBe(0);
  expect(JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8")).protocol).toEqual({
    worker_link: 4,
    update: 1,
  });
});

test.each([
  { channel: "stable", version: "0.2.0", feeds: ["latest", "beta"] },
  { channel: "beta", version: "0.2.0-beta.1", feeds: ["beta"] },
  { channel: "nightly", version: "0.2.0-nightly.1", feeds: ["nightly"] },
] as const)(
  "Windows $channel publication preserves installer, feeds, blockmap and updater eligibility",
  async ({ channel, version, feeds }) => {
    const directory = mkdtempSync(join(tmpdir(), "canopy-release-windows-unit-"));
    temporaryDirectories.push(directory);
    const artifact = join(directory, "artifacts/desktop-windows-x64");
    const assets = join(directory, "assets");
    mkdirSync(artifact, { recursive: true });
    const name = `Canopy-${version}-windows-x64.exe`;
    const installer = Buffer.from(`Windows installer ${version}`);
    const sha512 = createHash("sha512").update(installer).digest("base64");
    writeFileSync(join(artifact, name), installer);
    writeFileSync(join(artifact, `${name}.blockmap`), "Windows installer blockmap");
    writeFileSync(
      join(artifact, `${feeds[0]}.yml`),
      JSON.stringify({ version, files: [{ url: name, sha512, size: installer.length }], path: name, sha512 }),
    );

    await mergeDesktopUpdates(join(directory, "artifacts"), assets, channel, version);

    const manifest = await writeReleaseFiles(assets, {
      CANOPY_VERSION: version,
      CANOPY_CHANNEL: channel,
      CANOPY_RELEASE_TAG: `v${version}`,
      GITHUB_SHA: "abc123456789",
    });

    expect(manifest.assets).toEqual([expect.objectContaining({ app: "desktop", os: "windows", arch: "x64", name })]);
    expect(readFileSync(join(assets, name))).toEqual(installer);

    const checksums = readFileSync(join(assets, "checksums.txt"), "utf8");

    for (const file of [name, `${name}.blockmap`, ...feeds.map((feed) => `${feed}.yml`)]) {
      const contents = readFileSync(join(assets, file));
      expect(checksums).toContain(`${createHash("sha256").update(contents).digest("hex")}  ${file}\n`);
    }

    for (const feed of feeds) {
      expect(readFileSync(join(assets, `${feed}.yml`), "utf8")).toContain(sha512);
      expect(
        newestRelease(
          [
            {
              tag_name: `v${version}`,
              draft: false,
              prerelease: channel !== "stable",
              assets: readdirSync(assets).map((name) => ({ name })),
            },
          ],
          "0.1.0",
          feed === "latest" ? "stable" : feed,
          `${feed}.yml`,
        )?.tag_name,
      ).toBe(`v${version}`);
    }
  },
);

test("server-then-desktop publication keeps checksums.txt and manifest.json consistent and repeatable", async () => {
  const base = mkdtempSync(join(tmpdir(), "canopy-release-stages-unit-"));
  temporaryDirectories.push(base);

  const assets = join(base, "release-assets"),
    artifacts = join(base, "desktop-artifacts");

  const version = "0.2.0-nightly.3";

  const env = {
    GITHUB_SHA: "abc123456789",
    GITHUB_REPOSITORY: "itsoltech/canopy",
    CANOPY_VERSION: version,
    CANOPY_RELEASE_TAG: `v${version}`,
    CANOPY_CHANNEL: "nightly",
  };

  mkdirSync(assets);

  for (const name of ["canopy-gateway-linux-x64", "canopy-worker-linux-x64", "canopy-worker-windows-x64.exe"])
    writeFileSync(join(assets, name), `binary ${name}`);
  writeFileSync(join(assets, "canopy-worker-windows-x64.exe.licenses.txt"), "Canopy third-party notices\n");
  const sha256 = (path: string) => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

  const consistent = (manifest: Awaited<ReturnType<typeof writeReleaseFiles>>) => {
    const files = readdirSync(assets)
      .filter((name) => name !== "checksums.txt" && name !== "manifest.json")
      .sort();

    const checksums = readFileSync(join(assets, "checksums.txt"), "utf8")
      .trim()
      .split("\n")
      .map((line) => line.split("  "));

    expect(checksums.map(([, name]) => name)).toEqual(files);

    for (const [hash, name] of checksums) expect(hash).toBe(sha256(join(assets, name!)));
    expect(JSON.parse(readFileSync(join(assets, "manifest.json"), "utf8"))).toEqual(manifest);

    for (const asset of manifest.assets) {
      expect(files).toContain(asset.name);
      expect(asset.sha256).toBe(sha256(join(assets, asset.name)));
      expect(asset.url).toBe(`https://github.com/itsoltech/canopy/releases/download/v${version}/${asset.name}`);
    }
  };

  // Stage 1: server assets only.
  const server = await writeReleaseFiles(assets, env);
  consistent(server);
  expect(server.assets.map((asset) => asset.app)).toEqual(["gateway", "worker", "worker"]);
  // Stage 2: one desktop target finished (the other failed); feeds are merged next to the binaries.
  const linux = join(artifacts, "desktop-linux-x64");
  mkdirSync(linux, { recursive: true });
  const installer = `Canopy-${version}-linux-x64.AppImage`;
  writeFileSync(join(linux, installer), "appimage");
  writeFileSync(join(linux, `${installer}.blockmap`), "blockmap");
  const sha512 = new Bun.CryptoHasher("sha512").update("appimage").digest("base64");
  writeFileSync(
    join(linux, "nightly-linux.yml"),
    `version: ${version}\nfiles:\n  - url: ${installer}\n    sha512: ${sha512}\n    size: 8\npath: ${installer}\nsha512: ${sha512}\n`,
  );
  // download-artifact v5 flattens its output when only one target succeeds.
  await mergeDesktopUpdates(linux, assets, "nightly", version);
  const desktop = await writeReleaseFiles(assets, env);
  consistent(desktop);
  expect(desktop.assets.filter((asset) => asset.app !== "desktop")).toEqual([...server.assets]);
  expect(desktop.assets.filter((asset) => asset.app === "desktop").map((asset) => asset.name)).toEqual([installer]);
  expect(readFileSync(join(assets, "checksums.txt"), "utf8")).toContain("  nightly-linux.yml\n");
  // "Re-run failed jobs" adds the missing target: the same files are merged again plus the new one.
  const mac = join(artifacts, "desktop-darwin-arm64");
  mkdirSync(mac);
  const zip = `Canopy-${version}-darwin-arm64.zip`;
  writeFileSync(join(mac, zip), "zip");
  const zipSha512 = new Bun.CryptoHasher("sha512").update("zip").digest("base64");
  writeFileSync(
    join(mac, "nightly-mac.yml"),
    `version: ${version}\nfiles:\n  - url: ${zip}\n    sha512: ${zipSha512}\n    size: 3\npath: ${zip}\nsha512: ${zipSha512}\n`,
  );
  const rerun = join(base, "rerun-assets");
  mkdirSync(rerun);

  for (const asset of server.assets) copyFileSync(join(assets, asset.name), join(rerun, asset.name));
  await mergeDesktopUpdates(artifacts, rerun, "nightly", version);
  const repeated = await writeReleaseFiles(rerun, env);
  expect(repeated.assets.filter((asset) => asset.name !== zip)).toEqual([...desktop.assets]);
  expect(repeated.assets.find((asset) => asset.name === zip)?.app).toBe("desktop");
  const again = await writeReleaseFiles(rerun, env);
  expect({ ...again, published_at: "" }).toEqual({ ...repeated, published_at: "" });
});
