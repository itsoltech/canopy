import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tempDirs } from "@canopy/testing";
import { readDesktopSecrets } from "../src/desktop-secrets.ts";

const tempDir = tempDirs();

const storage = {
  encryptStringAsync: async (value: string) => Buffer.from(value, "utf8"),
  decryptStringAsync: async (data: Buffer) => ({ result: data.toString("utf8"), shouldReEncrypt: false }),
};

test("a new vault reopens with the same service credentials and no database passwords", async () => {
  const directory = tempDir("canopy-vault-fresh-");
  const credentials = await readDesktopSecrets(directory, storage);
  const sealed = readFileSync(join(directory, "secrets.enc"));
  expect(Object.keys(JSON.parse((await storage.decryptStringAsync(sealed)).result)).sort()).toEqual([
    "secretsKey",
    "serviceToken",
  ]);
  expect(await readDesktopSecrets(directory, storage)).toEqual(credentials);
});

test.each([false, true])(
  "legacy vault re-encryption preserves database passwords (runtime password present: %s)",
  async (runtimePassword) => {
    const directory = tempDir("canopy-vault-upgrade-");
    const path = join(directory, "secrets.enc");
    const credentials = { secretsKey: "fixture-key", serviceToken: "fixture-service" };

    const original = {
      ...credentials,
      databasePassword: "fixture-db",
      ...(runtimePassword && { runtimeDatabasePassword: "fixture-runtime" }),
      metadata: { version: 2 },
    };

    const sealed = await storage.encryptStringAsync(JSON.stringify(original));
    writeFileSync(path, sealed, { mode: 0o600 });

    const rotate = {
      ...storage,
      decryptStringAsync: async (data: Buffer) => ({ result: data.toString("utf8"), shouldReEncrypt: true }),
      encryptStringAsync: async (value: string) => Buffer.from("rotated:" + value),
    };

    await expect(
      readDesktopSecrets(directory, {
        ...rotate,
        encryptStringAsync: () => Promise.reject(new Error("Test keychain unavailable")),
      }),
    ).rejects.toThrow("Test keychain unavailable");
    expect(readFileSync(path).equals(sealed)).toBe(true);
    expect(await readDesktopSecrets(directory, storage)).toEqual(credentials);
    expect(readFileSync(path).equals(sealed)).toBe(true);
    expect(await readDesktopSecrets(directory, rotate)).toEqual(credentials);
    const rotated = readFileSync(path, "utf8");
    expect(rotated.startsWith("rotated:")).toBe(true);
    expect(JSON.parse(rotated.slice("rotated:".length))).toEqual(original);
  },
);

test("a missing vault cannot replace the original encryption key for a database being upgraded", async () => {
  for (const name of [
    "postgres/data",
    "gateway.sqlite",
    "gateway.sqlite.authority",
    "gateway.sqlite-wal",
    "local-worker/worker.json",
    "local-gateway-tls/certificate.pem",
  ]) {
    const directory = tempDir("canopy-vault-missing-");

    mkdirSync(dirname(join(directory, name)), { recursive: true });

    if (name === "postgres/data") mkdirSync(join(directory, name), { recursive: true });
    else writeFileSync(join(directory, name), "fixture");

    await expect(
      readDesktopSecrets(directory, {
        decryptStringAsync: () => {
          throw new Error("Unexpected decryption");
        },
        encryptStringAsync: () => {
          throw new Error("Unexpected key replacement");
        },
      }),
    ).rejects.toThrow("Restore secrets.enc");
    expect(existsSync(join(directory, "secrets.enc"))).toBe(false);
  }
});
