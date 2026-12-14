import { expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { boatWorkerRelease } from "./boat-bootstrap-release.ts";

const version = "1.2.3-nightly.7";
const root = "https://github.com/itsoltech/canopy/releases/download/v" + version + "/";
const name = "canopy-worker-linux-x64";
const sha256 = "ab".repeat(32);
const expected = { version, url: root + name, sha256 };

const published = {
  name,
  browser_download_url: root + name,
  state: "uploaded",
  size: 13000,
  digest: "sha256:" + sha256,
};

function release() {
  const manifest = {
    schema: 1,
    version,
    channel: "nightly",
    commit: "abcdef0",
    published_at: "2026-12-01T00:00:00Z",
    protocol: { worker_link: 1, update: 1 },
    assets: [{ app: "worker", os: "linux", arch: "x64", name, url: root + name, size: 13000, sha256 }],
  };

  const worker = { ...published };
  const keys = new Map<string, string>();
  const metadata = { signature: "" };

  function resolve(gateway = version, env: NodeJS.ProcessEnv = {}) {
    return boatWorkerRelease(gateway, env, undefined, {
      trustedManifestKeys: keys,
      async fetch(input) {
        switch (String(input)) {
          case "https://api.github.com/repos/itsoltech/canopy/releases/tags/v" + version:
            return Response.json({
              tag_name: "v" + version,
              draft: false,
              assets: [
                worker,
                { name: "manifest.json", browser_download_url: root + "manifest.json" },
                ...(metadata.signature
                  ? [{ name: "manifest.json.sig", browser_download_url: root + "manifest.json.sig" }]
                  : []),
              ],
            });
          case root + "manifest.json":
            return new Response(JSON.stringify(manifest));
          case root + "manifest.json.sig":
            return new Response(metadata.signature);
          default:
            throw new Error("Unexpected release URL");
        }
      },
    });
  }

  return { resolve, worker, manifest, metadata, keys };
}

test("Boat checks the public release against the GitHub digest, canonical URL, protocol and development pin", async () => {
  const { resolve, worker, manifest } = release();
  await expect(resolve()).resolves.toEqual(expected);

  worker.digest = "sha256:" + "00".repeat(32);
  await expect(resolve()).rejects.toThrow(/verify the Linux worker/);
  worker.digest = published.digest;

  worker.browser_download_url = "https://other.example.test/" + name;
  manifest.assets[0]!.url = worker.browser_download_url;
  await expect(resolve()).rejects.toThrow(/verify the Linux worker/);
  worker.browser_download_url = published.browser_download_url;
  manifest.assets[0]!.url = expected.url;
  manifest.protocol.worker_link = 9999;
  await expect(resolve()).rejects.toThrow(/verify the Linux worker/);
  manifest.protocol.worker_link = 1;

  const dev = "0.0.0-dev";
  const env = { CANOPY_BOAT_WORKER_VERSION: version, CANOPY_BOAT_WORKER_SHA256: sha256 };
  await expect(resolve(dev, env)).resolves.toEqual(expected);
  await expect(resolve(dev, { CANOPY_BOAT_WORKER_VERSION: version })).rejects.toThrow(/CANOPY_BOAT_WORKER_SHA256/);
  await expect(resolve(dev, { ...env, CANOPY_BOAT_WORKER_SHA256: "00".repeat(32) })).rejects.toThrow(
    /verify the Linux worker/,
  );
});

test("a pinned publisher key makes the GitHub digest insufficient for unsigned or altered Boat manifests", async () => {
  const { resolve, manifest, keys, metadata } = release();
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  keys.set("publisher", publicKey.export({ type: "spki", format: "pem" }).toString());
  await expect(resolve()).rejects.toThrow(/verify the Linux worker/);

  const bytes = Buffer.from("canopy-release-manifest-v1\n" + JSON.stringify(manifest));
  metadata.signature = JSON.stringify({
    schema: 1,
    algorithm: "ed25519",
    key_id: "publisher",
    signature: sign(null, bytes, privateKey).toString("base64"),
  });
  await expect(resolve()).resolves.toEqual(expected);
  manifest.commit = "changed";
  await expect(resolve()).rejects.toThrow(/verify the Linux worker/);
});
