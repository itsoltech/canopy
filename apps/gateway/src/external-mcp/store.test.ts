import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { registerSqliteSchemaFunctions } from "@canopy/db/sqlite-bootstrap";
import { parseObject, type JsonObject } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import {
  createSqliteSchema,
  createSqliteSchemaV10,
  createSqliteSchemaV11,
  SQLITE_SCHEMA_VERSION,
} from "../../../../packages/db/src/sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteSchema } from "../../../../packages/db/src/sqlite-schema/upgrade.ts";
import { createExternalMcpStore, type ExternalMcpSettings, type ExternalMcpStore } from "./store.ts";
import { webhookPayload } from "./webhooks/payload.ts";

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

function webhookFixture() {
  const { file, ownerId, otherOwnerId } = fixture();
  const projectId = Bun.randomUUIDv7();
  const threadId = Bun.randomUUIDv7();
  const turnId = Bun.randomUUIDv7();
  const db = new Database(file);
  registerSqliteSchemaFunctions(db);
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','project')").run(projectId, ownerId);
  db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,title,settings)
    VALUES(?,?,?,?,'main','gateway','anthropic','idle','Deployment token=excluded','{"model":"latest","instructions":"excluded"}')`).run(
    threadId,
    threadId,
    projectId,
    ownerId,
  );
  db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,input,status,last_seq,author_user_id)
    VALUES(?,?,1,'user','{"text":"excluded"}','completed',5,?)`).run(turnId, threadId, ownerId);

  const event = {
    id: Bun.randomUUIDv7(),
    event: "turn.completed",
    timestamp: new Date(now).toISOString(),
    threadId,
    turnId,
    interactionId: null,
    archiveSeq: null,
  };

  const runtime = ManagedRuntime.make(sqliteLayer(file, { existing: true }));

  function read(input: Parameters<typeof webhookPayload>[2] = event, owner = ownerId) {
    return runtime.runPromise(SqlClient.SqlClient.use((sql) => webhookPayload(sql, owner, input)));
  }

  return {
    db,
    event,
    ownerId,
    otherOwnerId,
    read,
    async [Symbol.asyncDispose]() {
      db.close();
      await runtime.dispose();
    },
  };
}

test("webhook delivery rechecks owner, thread audience, active project and enabled modules", async () => {
  await using gateway = webhookFixture();
  const { db, event, read, otherOwnerId, ownerId } = gateway;
  expect(await read(event, otherOwnerId)).toBeUndefined();
  expect(await read({ ...event, turnId: Bun.randomUUIDv7() })).toBeUndefined();
  expect(await read()).toContain(event.id);
  db.run("UPDATE threads SET memory_audience='conversation:private'");
  expect(await read()).toBeUndefined();
  db.run("UPDATE threads SET memory_audience=''");
  db.run("UPDATE projects SET archived_at=created_at");
  expect(await read()).toBeUndefined();
  db.run("UPDATE projects SET archived_at=NULL");
  expect(await read()).toContain(event.id);
  db.query(`INSERT INTO user_settings(user_id,settings,version) VALUES(?,'{"modules":{"enabled":["bots"]}}',1)`).run(
    ownerId,
  );
  expect(await read()).toBeUndefined();
});

test("a resolved webhook request keeps its status without disclosing answers or private pending fields", async () => {
  await using gateway = webhookFixture();
  const { db, event, read, ownerId } = gateway;

  const insert = db.query(`INSERT INTO interaction_requests(id,thread_id,turn_id,kind,tool_name,request,routed_to)
    VALUES(?,?,?,?,?,?,'human')`);

  function ask(kind: string, tool: string, request: JsonObject, turnId: string | null = event.turnId) {
    const id = Bun.randomUUIDv7();
    insert.run(id, event.threadId, turnId, kind, tool, JSON.stringify(request));

    return id;
  }

  const interactionId = ask("question", "AskUserQuestion", {
    input: {
      questions: [
        {
          question: "Confirm release",
          options: [{ label: "Proceed", description: "Bearer excluded", private: "excluded" }],
        },
        { question: "excluded", options: [{ label: "excluded" }], isSecret: true },
      ],
    },
  });

  db.query(`UPDATE interaction_requests SET status='answered',answered_at=created_at,answered_by=?,response='{"answerJson":"excluded"}'
    WHERE id=?`).run(ownerId, interactionId);
  const input = { ...event, event: "interaction.created", interactionId };
  expect(await read({ ...input, turnId: null })).toBeUndefined();
  expect(parseObject((await read(input))!)).toMatchObject({
    interactionId,
    interaction: {
      id: interactionId,
      status: "answered",
      prompt: "Confirm release",
      options: [{ label: "Proceed", description: "Bearer [redacted]" }],
    },
    pendingInteractions: [],
    thread: { hasPendingRequests: false },
  });

  const permissionId = ask("permission", "run excluded", {
    subject: { type: "command", command: "excluded" },
    reason: "excluded",
  });

  const formId = ask("elicitation", "mcp_elicitation", {
    message: "Choose location",
    requestedSchema: {
      properties: { region: { title: "Region", oneOf: [{ title: "West", const: "excluded" }], default: "excluded" } },
    },
  });

  ask("elicitation", "mcp_elicitation", {
    message: "excluded",
    requestedSchema: { properties: { region: { title: "excluded" }, key: { type: "string", format: "password" } } },
  });
  ask("elicitation", "mcp_elicitation", { mode: "url", message: "excluded", url: "https://example.test/excluded" });
  const privateId = ask("question", "request_user_input", { secret: true, message: "excluded" }, null);
  const body = await read(input);
  expect(body).not.toContain("excluded");
  expect(parseObject(body!)).toMatchObject({
    interaction: { id: interactionId, status: "answered" },
    thread: { hasPendingRequests: true },
    pendingInteractions: expect.arrayContaining([
      expect.objectContaining({ id: permissionId, kind: "permission", operation: "command" }),
      expect.objectContaining({ id: privateId, kind: "question", questions: [{ secret: true }] }),
      expect.objectContaining({
        id: formId,
        kind: "elicitation",
        prompt: "Choose location",
        options: [{ label: "West" }],
      }),
    ]),
  });
  db.query("UPDATE interaction_requests SET expires_at='2000-01-01T00:00:00.000000Z' WHERE id=?").run(privateId);
  const expired = parseObject((await read({ ...input, turnId: null, interactionId: privateId }))!);
  expect(expired).not.toHaveProperty("turn");
  expect(expired["interaction"]).toMatchObject({ id: privateId, status: "expired" });
  expect(expired["pendingInteractions"]).not.toContainEqual(expect.objectContaining({ id: privateId }));
});

test("archive webhooks select completed assistant text and redact a private path spanning the 32 KiB limit", async () => {
  await using gateway = webhookFixture();
  const { db, event, read } = gateway;

  const insert =
    db.query(`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,parent_item_id,first_seq,last_seq)
    VALUES(?,?,?,'agent_message','completed',?,?,?,?)`);

  function message(seq: number, text: string, phase: string, parent: string | null = null) {
    insert.run(
      event.threadId,
      String(seq),
      event.turnId,
      JSON.stringify({ agentMessage: { text, phase } }),
      parent,
      seq,
      seq,
    );
  }

  const prefix = "A".repeat(32 * 1024 - 15) + " ";
  message(0, 'Result with password="sensitive excluded" and https://user:excluded@example.test', "");
  expect(parseObject((await read())!)["finalMessage"]).toBe(
    "Result with password=[redacted] and https://[redacted]@example.test",
  );
  message(1, prefix + "/excluded/thread-secrets/file more text", "final_answer");
  message(2, "excluded", "commentary");
  message(3, "excluded", "final_answer", "subagent");
  db.run("UPDATE threads SET archived_at=created_at,status='archived'");
  const body = await read({ ...event, event: "thread.archived", turnId: null, archiveSeq: "3" });
  expect(body).not.toContain("excluded");
  const payload = parseObject(body!);
  expect(payload).not.toHaveProperty("turn");
  expect(payload["finalMessage"]).toBe(prefix + "[private file]");
  expect(payload["finalMessageTruncated"]).toBe(true);
});
