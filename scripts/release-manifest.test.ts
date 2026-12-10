import { expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeReleaseFiles } from "./release-manifest.ts";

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
