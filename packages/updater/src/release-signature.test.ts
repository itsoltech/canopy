import { expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReleaseMirror } from "./mirror.ts";
import { ReleaseSource, type ReleaseManifest, type ReleaseSourceOptions } from "./release.ts";

const manifestUrl = "https://github.com/itsoltech/canopy/releases/download/v1.2.3/manifest.json";

const manifest: ReleaseManifest = {
  schema: 1,
  version: "1.2.3",
  channel: "stable",
  commit: "abcdef0",
  published_at: "2026-12-03T00:00:00Z",
  protocol: { worker_link: 1, update: 1 },
  assets: [
    {
      app: "worker",
      os: "linux",
      arch: "x64",
      name: "canopy-worker-linux-x64",
      url: "https://example.invalid/worker",
      sha256: createHash("sha256").update("binary").digest("hex"),
      size: 6,
    },
  ],
};

const raw = JSON.stringify(manifest, null, 2) + "\n";

const keyPair = () =>
  generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

const first = keyPair();
const second = keyPair();

const keys = new Map([
  ["first", first.publicKey],
  ["second", second.publicKey],
]);

const envelope = (keyId = "first", privateKey = first.privateKey) => ({
  schema: 1,
  algorithm: "ed25519",
  key_id: keyId,
  signature: sign(null, Buffer.from("canopy-release-manifest-v1\n" + raw), privateKey).toString("base64"),
});

function upstream(signature: string | undefined, options: ReleaseSourceOptions = {}, bytes = raw) {
  const requests: string[] = [];
  const metadata = { signature, signatureStatus: 200 };

  const source = new ReleaseSource({
    indexUrl: false,
    cacheMs: 0,
    trustedManifestKeys: keys,
    ...options,
    fetch: async (input) => {
      const url = String(input);
      requests.push(url);

      if (url.endsWith("/releases/tags/v1.2.3"))
        return Response.json({
          tag_name: "v1.2.3",
          assets: [
            { name: "manifest.json", browser_download_url: manifestUrl },
            ...(metadata.signature === undefined
              ? []
              : [{ name: "manifest.json.sig", browser_download_url: manifestUrl + ".sig" }]),
          ],
        });

      if (url === manifestUrl) return new Response(bytes);

      if (url === manifestUrl + ".sig") return new Response(metadata.signature, { status: metadata.signatureStatus });

      if (url === manifest.assets[0]?.url) return new Response("binary");
      throw new Error("Unexpected request");
    },
  });

  return { source, requests, metadata };
}

test("both publisher keys verify the exact bytes during rotation", async () => {
  for (const [id, privateKey] of [
    ["first", first.privateKey],
    ["second", second.privateKey],
  ] as const) {
    const { source, requests } = upstream(JSON.stringify(envelope(id, privateKey)), { requireSignature: true });
    expect(await source.resolve("v1.2.3")).toEqual(manifest);
    expect(requests.at(-1)).toBe(manifestUrl + ".sig");
  }
});

test.each([
  [
    "one changed byte",
    raw.replace("/worker", "/workes"),
    JSON.stringify(envelope()),
    "Invalid release manifest signature",
  ],
  ["one missing newline", raw.trimEnd(), JSON.stringify(envelope()), "Invalid release manifest signature"],
  ["wrong signature", raw, JSON.stringify(envelope("first", second.privateKey)), "Invalid release manifest signature"],
  [
    "truncated signature",
    raw,
    JSON.stringify({ ...envelope(), signature: envelope().signature.slice(0, 84) }),
    "Invalid release manifest signature",
  ],
  ["unrecognised key", raw, JSON.stringify(envelope("third")), "Unknown release manifest signing key"],
  [
    "unknown algorithm",
    raw,
    JSON.stringify({ ...envelope(), algorithm: "rsa" }),
    "Invalid release manifest signature envelope",
  ],
  ["malformed envelope", raw, "{", "Invalid release manifest signature envelope"],
])("mirror rejects %s before downloading a worker", async (_, bytes, signature, error) => {
  const { source, requests } = upstream(signature, {}, bytes);
  const directory = await mkdtemp(join(tmpdir(), "canopy-release-signature-"));

  try {
    await expect(new ReleaseMirror(directory, manifest.version, source).artifact("linux", "x64")).rejects.toThrow(
      error,
    );
    expect(requests.at(-1)).toBe(manifestUrl + ".sig");
    expect(requests).not.toContain(manifest.assets[0]!.url);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("discovery of a signature invalidates an unsigned manifest cache hit for the same tag", async () => {
  const { source, metadata } = upstream(undefined);
  expect(await source.version(manifest.version)).toEqual(manifest);
  metadata.signature = JSON.stringify(envelope("third"));
  await expect(source.version(manifest.version)).rejects.toThrow("Unknown release manifest signing key");
});

test("a missing advertised signature fails closed even when signatures are optional", async () => {
  const { source, metadata } = upstream(JSON.stringify(envelope()));
  metadata.signatureStatus = 404;
  await expect(source.version(manifest.version)).rejects.toThrow("HTTP 404");
});

test("strict mode rejects unsigned cached manifests, unavailable signatures and an empty keyring", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-strict-mirror-"));

  try {
    await writeFile(join(directory, "manifest-1.2.3.json"), raw);
    const { source, requests } = upstream(undefined);
    expect(await new ReleaseMirror(directory, manifest.version, source).manifest()).toEqual(manifest);
    expect(requests).toEqual([]);

    const strict = upstream(undefined, { requireSignature: true });
    await expect(new ReleaseMirror(directory, manifest.version, strict.source).manifest()).rejects.toThrow(
      "signature is required",
    );
    const noKeys = upstream(JSON.stringify(envelope()), { requireSignature: true, trustedManifestKeys: new Map() });
    await expect(noKeys.source.version(manifest.version)).rejects.toThrow("No trusted release manifest signing keys");
    const optional = upstream(JSON.stringify(envelope()), { trustedManifestKeys: new Map() });
    expect(await optional.source.version(manifest.version)).toEqual(manifest);
    expect(optional.requests).not.toContain(manifestUrl + ".sig");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
