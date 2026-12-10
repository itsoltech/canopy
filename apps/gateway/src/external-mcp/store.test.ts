import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ManagedRuntime } from "effect";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDirs } from "@canopy/testing";
import {
  createSqliteSchema,
  createSqliteSchemaV10,
  createSqliteSchemaV11,
  SQLITE_SCHEMA_VERSION,
} from "../../../../packages/db/src/sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteSchema } from "../../../../packages/db/src/sqlite-schema/upgrade.ts";
import { createExternalMcpStore, type ExternalMcpSettings, type ExternalMcpStore } from "./store.ts";

const directory = tempDirs();
const issuer = "https://gateway.example.test";
const resource = issuer + "/mcp";
const redirectUri = "https://client.example.test/callback";
const codeChallenge = "K".repeat(43);
const browserBinding = "B".repeat(43);
const originSettings = { origin: issuer, enabled: true, port: 24446 };

const proxySettings = {
  ...originSettings,
  exposure: "proxy",
  listenHost: "",
  portAutomatic: false,
  proxyOrigin: issuer,
  tailscalePort: 0,
  tailscaleOrigin: "",
  serve: null,
} satisfies ExternalMcpSettings;

const now = Date.UTC(2026, 11, 3);
const hour = 60 * 60_000;
const day = 24 * hour;

function fixture(initializer = createSqliteSchema) {
  const file = join(directory("canopy-mcp-oauth-"), "gateway.sqlite");
  const ownerId = Bun.randomUUIDv7();
  const otherOwnerId = Bun.randomUUIDv7();
  using db = new Database(file, { create: true });
  initializer(db);
  const insert = db.query("INSERT INTO users (id,email,display_name,role) VALUES(?,?,'Owner','admin')");
  insert.run(ownerId, "owner@example.test");
  insert.run(otherOwnerId, "other@example.test");

  return { file, ownerId, otherOwnerId, issuer, now };
}

function open(file: string) {
  const runtime = ManagedRuntime.make(sqliteLayer(file, { existing: true }));

  return { store: createExternalMcpStore(runtime), [Symbol.asyncDispose]: () => runtime.dispose() };
}

type Scope = { ownerId: string; issuer: string; now: number };

async function prepareAuthorization(store: ExternalMcpStore, scope: Scope) {
  const client = await store.registerClient({ ...scope, redirectUris: [redirectUri], clientName: "Example app" });

  if (!client) throw new Error("Missing registered client");
  const claims = { ...scope, clientId: client.clientId, redirectUri, codeChallenge, resource };

  const request = await store.createAuthorization({
    ...claims,
    browserBinding,
    scope: "canopy:control",
    state: "state",
  });

  if (!request) throw new Error("Missing authorization request");

  return { claims, consent: { ...scope, authorizationId: request.authorizationId }, client };
}

async function authorize(store: ExternalMcpStore, scope: Scope) {
  const { claims, consent } = await prepareAuthorization(store, scope);
  expect(await store.approveAuthorization(consent)).toMatchObject({ authorizationId: consent.authorizationId });
  const continuation = await store.continueAuthorization({ ...consent, browserBinding });

  if (!continuation) throw new Error("Missing authorization code");
  const tokens = await store.exchangeCode({ ...claims, code: continuation.code });

  if (!tokens) throw new Error("Missing issued tokens");

  return { claims, tokens };
}

test("v10 upgrade preserves the owner and file-backed consent binds the browser and consumes a code once across connections", async () => {
  const { file, ...scope } = fixture(createSqliteSchemaV10);
  {
    using db = new Database(file);
    expect(sqliteArchiveVersion(db)).toBe(10);
    upgradeSqliteSchema(db);
    expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  }

  const { claims, consent } = await (async () => {
    await using gateway = open(file);
    expect(await gateway.store.loadSettings(scope.ownerId)).toBeUndefined();
    await gateway.store.saveSettings(scope.ownerId, originSettings);
    const prepared = await prepareAuthorization(gateway.store, scope);
    expect(await gateway.store.continueAuthorization({ ...prepared.consent, browserBinding })).toBeNull();
    expect(await gateway.store.approveAuthorization({ ...prepared.consent, ownerId: scope.otherOwnerId })).toBeNull();
    expect(await gateway.store.approveAuthorization(prepared.consent)).toMatchObject({ state: "state", redirectUri });

    return prepared;
  })();

  await using gateway = open(file);
  await using peer = open(file);
  const { store } = gateway;
  expect(await store.loadSettings(scope.ownerId)).toEqual(proxySettings);
  expect(await store.listPendingAuthorizations(scope)).toEqual([]);
  expect(await store.continueAuthorization({ ...consent, browserBinding: "M".repeat(43) })).toBeNull();

  const continuations = await Promise.all([
    store.continueAuthorization({ ...consent, browserBinding }),
    peer.store.continueAuthorization({ ...consent, browserBinding }),
  ]);

  const continuation = continuations.find((result) => result !== null);
  expect(continuations.filter(Boolean)).toHaveLength(1);

  if (!continuation) throw new Error("Missing authorization code");
  const exchange = { ...claims, code: continuation.code };
  expect(await store.exchangeCode({ ...exchange, redirectUri: redirectUri + "?" })).toBeNull();
  expect(await store.exchangeCode({ ...exchange, codeChallenge: "L".repeat(43) })).toBeNull();
  expect(await store.exchangeCode({ ...exchange, resource: resource + "/" })).toBeNull();
  const exchanges = await Promise.all([store.exchangeCode(exchange), peer.store.exchangeCode(exchange)]);
  const tokens = exchanges.find((result) => result !== null);
  expect(exchanges.filter(Boolean)).toHaveLength(1);

  if (!tokens) throw new Error("Missing issued tokens");
  const access = { ...scope, accessToken: tokens.accessToken, resource };
  expect(await store.verifyAccessToken(access)).toMatchObject({ clientId: claims.clientId, redirectUri });
  expect(await store.verifyAccessToken({ ...access, now: now + hour })).toBeNull();
  expect(await store.verifyAccessToken({ ...access, ownerId: scope.otherOwnerId })).toBeNull();
  using db = new Database(file, { readonly: true });
  const digests = db.query("SELECT digest FROM external_mcp_tokens ORDER BY kind").values();
  const hash = (token: string) => new Bun.CryptoHasher("sha256").update(token).digest("hex");
  expect(digests).toEqual([[hash(tokens.accessToken)], [hash(tokens.refreshToken)]]);
});

test("v11 keeps the existing proxy issuer and port and persists exposure settings across restart", async () => {
  const { file, ownerId, otherOwnerId } = fixture(createSqliteSchemaV11);
  const legacyPort = 24496;
  {
    using db = new Database(file);
    db.query("INSERT INTO external_mcp_settings(owner_user_id,enabled,origin,port) VALUES (?,1,?,?)").run(
      ownerId,
      issuer,
      legacyPort,
    );
    expect(sqliteArchiveVersion(db)).toBe(11);
    upgradeSqliteSchema(db);
    expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  }

  const tailscaleOrigin = "https://gateway.tailnet.example.test:8448";

  const tailscale = {
    enabled: true,
    origin: tailscaleOrigin,
    port: 24497,
    exposure: "tailscale",
    listenHost: "::1",
    portAutomatic: true,
    proxyOrigin: issuer,
    tailscalePort: 8448,
    tailscaleOrigin,
    serve: { port: 8448, host: "gateway.tailnet.example.test", target: "http://[::1]:24497" },
  } satisfies ExternalMcpSettings;

  {
    await using gateway = open(file);
    expect(await gateway.store.loadSettings(ownerId)).toEqual({ ...proxySettings, port: legacyPort });
    await gateway.store.saveSettings(ownerId, tailscale);
  }

  await using gateway = open(file);
  expect(await gateway.store.loadSettings(ownerId)).toEqual(tailscale);
  expect(await gateway.store.loadSettings(otherOwnerId)).toBeUndefined();
});

test("refresh extends inactivity expiry and a concurrent replay revokes the whole token family", async () => {
  const { file, ...scope } = fixture();
  await using gateway = open(file);
  await using peer = open(file);
  const { store } = gateway;
  await store.saveSettings(scope.ownerId, originSettings);
  const { claims, tokens } = await authorize(store, scope);
  const firstRotation = { ...claims, refreshToken: tokens.refreshToken, now: now + 29 * day };
  const rotated = await store.refreshTokens(firstRotation);

  if (!rotated) throw new Error("Missing rotated tokens");
  const nextRotation = { ...claims, refreshToken: rotated.refreshToken, now: now + 31 * day };
  // The original token has now expired. Its replay cannot revoke a grant kept active by valid refreshes.
  expect(await store.refreshTokens({ ...firstRotation, now: nextRotation.now })).toBeNull();
  expect(await store.refreshTokens({ ...nextRotation, resource: resource + "/other" })).toBeNull();
  const results = await Promise.all([store.refreshTokens(nextRotation), peer.store.refreshTokens(nextRotation)]);
  const successor = results.find((result) => result !== null);
  expect(results.filter(Boolean)).toHaveLength(1);

  if (!successor) throw new Error("Missing successor before replay");
  expect(await store.verifyAccessToken({ ...nextRotation, accessToken: successor.accessToken })).toBeNull();
  expect(await store.refreshTokens({ ...nextRotation, refreshToken: successor.refreshToken })).toBeNull();
  expect(await store.listGrants(nextRotation)).toEqual([]);
});

test("disable preserves grants for administration and changing issuer deletes stale grants and pending consent", async () => {
  const { file, ...scope } = fixture();
  await using gateway = open(file);
  const { store } = gateway;
  await store.saveSettings(scope.ownerId, originSettings);
  const { claims, tokens } = await authorize(store, scope);
  const { consent } = await prepareAuthorization(store, scope);
  const access = { ...scope, accessToken: tokens.accessToken, resource };
  const serve = { port: 8448, host: "gateway.tailnet.example.test", target: "http://127.0.0.1:24446" };
  await store.saveSettings(scope.ownerId, { ...proxySettings, serve });
  expect(await store.verifyAccessToken(access)).toMatchObject({ clientId: claims.clientId });
  expect(await store.getPendingAuthorization(consent)).not.toBeNull();
  await store.saveSettings(scope.ownerId, { ...proxySettings, enabled: false, serve: null });
  expect(await store.loadSettings(scope.ownerId)).toEqual({ ...proxySettings, enabled: false });
  expect(await store.verifyAccessToken(access)).toBeNull();
  expect(await store.refreshTokens({ ...claims, refreshToken: tokens.refreshToken })).toBeNull();
  expect(await store.approveAuthorization(consent)).toBeNull();
  expect(await store.listGrants(scope)).toHaveLength(1);
  await expect(
    store.saveSettings(scope.ownerId, { ...originSettings, origin: "https://new.example.test", port: 0 }),
  ).rejects.toThrow();
  expect(await store.listGrants(scope)).toHaveLength(1);
  expect(await store.getPendingAuthorization(consent)).not.toBeNull();

  await store.saveSettings(scope.ownerId, { ...originSettings, origin: "https://new.example.test" });
  expect(await store.listGrants(scope)).toEqual([]);
  expect(await store.getPendingAuthorization(consent)).toBeNull();
  expect(await store.registerClient({ ...scope, redirectUris: [redirectUri] })).toBeNull();
  await store.saveSettings(scope.ownerId, originSettings);
  expect(await store.verifyAccessToken(access)).toBeNull();
});

test("full DCR capacity reclaims an unused registration and protects pending consent and active grants", async () => {
  const { file, ...scope } = fixture();
  await using gateway = open(file);
  const { store } = gateway;
  await store.saveSettings(scope.ownerId, originSettings);
  const active = await authorize(store, scope);
  const pending = await prepareAuthorization(store, scope);
  const unused = await store.registerClient({ ...scope, redirectUris: [redirectUri] });

  if (!unused) throw new Error("Missing unused registration");

  for (let i = 3; i < 128; i++) {
    expect(await store.registerClient({ ...scope, now: now + 1, redirectUris: [redirectUri] })).not.toBeNull();
  }

  expect(await store.registerClient({ ...scope, now: now + 1, redirectUris: [redirectUri] })).toBeNull();
  const later = { ...scope, now: now + 6 * 60_000 };
  expect(await store.registerClient({ ...later, redirectUris: [redirectUri] })).not.toBeNull();
  expect(await store.getClient({ ...scope, clientId: unused.clientId })).toBeNull();
  expect(await store.getPendingAuthorization({ ...pending.consent, now: later.now })).not.toBeNull();
  const access = { ...later, accessToken: active.tokens.accessToken, resource };
  expect(await store.verifyAccessToken(access)).not.toBeNull();

  await store.revokeToken({ ...later, clientId: pending.client.clientId, token: active.tokens.accessToken });
  expect(await store.verifyAccessToken(access)).not.toBeNull();
  await store.revokeToken({ ...later, clientId: active.claims.clientId, token: active.tokens.accessToken });
  expect(await store.verifyAccessToken(access)).toBeNull();
  expect(
    await store.refreshTokens({ ...active.claims, now: later.now, refreshToken: active.tokens.refreshToken }),
  ).toBeNull();
});
