import { describe, expect, test } from "bun:test";
import { createCipheriv, randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, envelopeKeyId, loadSecretsKey, type SecretContext } from "@canopy/db/secrets";
import { loadSecretsKeyRing, SecretsKeyRing } from "./secrets-key-ring.ts";

const context: SecretContext = { table: "project_secrets", column: "ciphertext", rowId: ["p1", "TOKEN"] };

function errorOf(run: () => void): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : "non-error";
  }

  throw new Error("expected a failure");
}

describe("secrets", () => {
  const key = randomBytes(32);

  test("round trip; every encryption uses a fresh IV", () => {
    const a = encryptSecret(key, "sk-proxy");
    const b = encryptSecret(key, "sk-proxy");
    expect(decryptSecret(key, a)).toBe("sk-proxy");
    expect(a.equals(b)).toBe(false);
  });

  test("tampering or a wrong key fails instead of returning garbage", () => {
    const envelope = encryptSecret(key, "sk-proxy");
    envelope[envelope.length - 1]! ^= 1;
    expect(() => decryptSecret(key, envelope)).toThrow();
    expect(() => decryptSecret(randomBytes(32), encryptSecret(key, "x"))).toThrow();
  });

  test("master key from the environment must be 32 bytes", () => {
    expect(() => loadSecretsKey({})).toThrow("CANOPY_SECRETS_KEY is not set");
    expect(() => loadSecretsKey({ CANOPY_SECRETS_KEY: Buffer.from("short").toString("base64") })).toThrow("32 bytes");
    expect(loadSecretsKey({ CANOPY_SECRETS_KEY: key.toString("base64") }).equals(key)).toBe(true);
  });
});

describe("secrets key ring", () => {
  const root = randomBytes(32);
  const a = randomBytes(32);
  const b = randomBytes(32);
  const env = { CANOPY_SECRETS_KEY: root.toString("base64") };

  test("CANOPY_SECRETS_KEY alone keeps v1: old gateways read what it writes", () => {
    const ring = loadSecretsKeyRing(env);
    const sealed = ring.seal("value", context);

    expect([ring.activeKeyId, envelopeKeyId(sealed), decryptSecret(root, sealed)]).toEqual([
      "env-v1",
      "env-v1",
      "value",
    ]);
    expect(ring.open(encryptSecret(root, "stored before"), context)).toBe("stored before");
  });

  test("a v2 envelope opens only in the table, column, row and owner it was sealed for", () => {
    const ring = new SecretsKeyRing(root, new Map([["k1", a]]), "k1");
    const owned = { ...context, ownerUserId: "u1" };
    const sealed = ring.seal("value", owned);

    expect([envelopeKeyId(sealed), ring.open(sealed, owned)]).toEqual(["k1", "value"]);

    for (const moved of [
      { ...owned, rowId: ["p1", "OTHER"] },
      { ...owned, rowId: ["p2", "TOKEN"] },
      { ...owned, rowId: ["p1\u0000TOKEN"] },
      { ...owned, table: "project_logins" },
      { ...owned, column: "credentials" },
      { ...owned, ownerUserId: "u2" },
      context,
    ])
      expect(errorOf(() => ring.open(sealed, moved))).toContain("failed authentication");

    expect(() => decryptSecret(root, sealed)).toThrow('key ID "k1"');
    expect(() => ring.seal("value", { ...context, rowId: [] })).toThrow("row identity");
    expect(() => ring.open(sealed, { ...owned, ownerUserId: "" })).toThrow("row identity");
  });

  test("rotation: B seals new rows, A still opens old ones, re-sealing lets A go", () => {
    const onA = new SecretsKeyRing(root, new Map([["a", a]]), "a");

    const onB = new SecretsKeyRing(
      root,
      new Map([
        ["a", a],
        ["b", b],
      ]),
      "b",
    );

    const onlyB = new SecretsKeyRing(root, new Map([["b", b]]), "b");
    const legacy = encryptSecret(root, "v1 value");
    const old = onA.seal("a value", context);
    const fresh = onB.seal("b value", context);

    expect([envelopeKeyId(old), envelopeKeyId(fresh)]).toEqual(["a", "b"]);
    expect([onB.open(legacy, context), onB.open(old, context), onB.open(fresh, context)]).toEqual([
      "v1 value",
      "a value",
      "b value",
    ]);
    expect([onB.isCurrent(legacy), onB.isCurrent(old), onB.isCurrent(fresh)]).toEqual([false, false, true]);

    const rotated = [legacy, old].map((envelope) => onB.seal(onB.open(envelope, context), context));
    expect(rotated.map((envelope) => onlyB.open(envelope, context))).toEqual(["v1 value", "a value"]);
    expect(errorOf(() => onlyB.open(old, context))).toBe(
      'A secret in project_secrets.ciphertext uses key ID "a". Add that key to CANOPY_SECRETS_KEYS.',
    );
  });

  test("a v1 envelope whose IV happens to look like a v2 header still opens", () => {
    const iv = Buffer.from("\u0000CNPYSE\u0002\u0001a\u0000\u0000", "latin1");
    const cipher = createCipheriv("aes-256-gcm", root, iv);
    const data = Buffer.concat([cipher.update("legacy value", "utf8"), cipher.final()]);
    const envelope = Buffer.concat([iv, cipher.getAuthTag(), data]);
    const ring = new SecretsKeyRing(root, new Map([["a", a]]), "a");

    expect([envelopeKeyId(envelope), ring.open(envelope, context), decryptSecret(root, envelope)]).toEqual([
      "a",
      "legacy value",
      "legacy value",
    ]);
  });

  test("key ring settings are validated without echoing key material", () => {
    const entry = (id: string, key: Buffer) => `${id}:${key.toString("base64")}`;

    const ring = loadSecretsKeyRing({
      ...env,
      CANOPY_SECRETS_KEYS: `${entry("k-2025", a)}, ${entry("k-2026", b)}`,
      CANOPY_SECRETS_ACTIVE_KEY_ID: "k-2026",
    });

    expect([ring.keyIds, ring.activeKeyId, ring.root.equals(root)]).toEqual([["k-2025", "k-2026"], "k-2026", true]);

    const messages = [
      { CANOPY_SECRETS_KEYS: a.toString("base64") },
      { CANOPY_SECRETS_KEYS: entry("env-v1", a) },
      { CANOPY_SECRETS_KEYS: `${entry("k1", a)} ${entry("k1", b)}` },
      { CANOPY_SECRETS_KEYS: `k1:${a.subarray(0, 16).toString("base64")}` },
      { CANOPY_SECRETS_KEYS: entry("k1", a), CANOPY_SECRETS_ACTIVE_KEY_ID: b.toString("base64") },
    ].map((extra) => errorOf(() => loadSecretsKeyRing({ ...env, ...extra })));

    expect(messages.map((message) => message.slice(0, 40))).toEqual([
      "CANOPY_SECRETS_KEYS lists ID:BASE64 entr",
      "CANOPY_SECRETS_KEYS lists ID:BASE64 entr",
      'CANOPY_SECRETS_KEYS lists key ID "k1" mo',
      'CANOPY_SECRETS_KEYS key "k1" must decode',
      "CANOPY_SECRETS_ACTIVE_KEY_ID must name a",
    ]);

    for (const material of [root, a, b].flatMap((k) => [k.toString("base64"), k.subarray(0, 16).toString("base64")]))
      expect(messages.some((message) => message.includes(material))).toBe(false);
  });
});
