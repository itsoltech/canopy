import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { PermissionMode, Provider, ui } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { routedPinnedTransport } from "@canopy/transport";
import { Code, createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  extractResourceMetadataUrl,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InvalidGrantError, InvalidTargetError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { OAuthMetadataSchema } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { Schema } from "effect";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { externalMcpApi } from "../../apps/gateway/src/external-mcp/bridge.ts";
import { ExternalMcpService } from "../../apps/gateway/src/external-mcp/service.ts";
import { createExternalMcpStore } from "../../apps/gateway/src/external-mcp/store.ts";
import { WebhookService } from "../../apps/gateway/src/external-mcp/webhooks/service.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { parseStatus } from "../../apps/gateway/src/network/tailscale/status.ts";
import { checkMcpInteractions, checkMcpMessages } from "./support/external-mcp-interactions.ts";
import {
  checkWebhookFilters,
  checkWebhookLifecycle,
  checkWebhookRetries,
  checkWebhookTools,
  webhookReceiver,
  revokeClient,
  type WebhookCheck,
} from "./support/external-mcp-webhooks.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { statusJson, type FakeServe } from "./support/tailscale.ts";

const makeTemp = tempDirs();
const host = "127.0.0.1";
const redirectUri = "http://127.0.0.1:31245/callback";
const clientName = "Integration client";
const scope = "canopy:control";
const state = "integration-state";

function required<A>(value: A | null | undefined, field: string): A {
  if (value === undefined || value === null) throw new Error(`Missing ${field}`);

  return value;
}

function sqliteStorage() {
  return { file: join(makeTemp("canopy-external-mcp-"), "gateway.sqlite"), key: randomBytes(32) };
}

async function withGateway<A>(
  { file, key }: ReturnType<typeof sqliteStorage>,
  run: (gateway: ScriptedTestGateway) => Promise<A>,
  worker?: Pick<ScriptedTestGateway, "workerId" | "workerCredential">,
  {
    delivery,
    ...options
  }: Partial<Pick<ConstructorParameters<typeof ExternalMcpService>[0], "host" | "tailscale" | "pollMs">> & {
    delivery?: ReturnType<typeof webhookReceiver>["options"];
  } = {},
): Promise<A> {
  const gateway = await openScriptedSqliteTestGateway(
    file,
    key,
    { worker: { hello: { capabilities: ["full_access"] } } },
    worker,
  );

  const service = new ExternalMcpService({
    ownerId: gateway.userId,
    host,
    store: createExternalMcpStore(gateway.runtime),
    api: externalMcpApi(gateway.core, (next) => next),
    webhooks: new WebhookService({
      runtime: gateway.runtime,
      ownerId: gateway.userId,
      secretsKey: gateway.secretsKey,
      ...delivery,
    }),
    accepting: () => true,
    ...options,
  });

  gateway.core[coreState].externalMcp = service;

  try {
    await service.start();

    return await run(gateway);
  } finally {
    try {
      await service.close();
    } finally {
      await gateway.close();
    }
  }
}

async function enableMcp(api: ScriptedTestGateway["api"]) {
  const reservation = Bun.serve({ hostname: host, port: 0, fetch: () => new Response(null, { status: 404 }) });
  const port = required(reservation.port, "loopback port");
  await reservation.stop(true);
  const origin = `http://${host}:${port}`;
  const settings = { enabled: true, origin, port };
  const status = await api.updateExternalMcp(settings);
  expect(status).toMatchObject({
    ...settings,
    listenHost: host,
    listening: true,
    portAutomatic: false,
    endpointUrl: `${origin}/mcp`,
    error: "",
  });

  return { settings, resource: new URL(status.endpointUrl) };
}

async function register(resource: URL, fetchFn: FetchLike = fetch) {
  const challenge = await fetchFn(resource);
  expect(challenge.status).toBe(401);
  const resourceMetadataUrl = required(extractResourceMetadataUrl(challenge), "resource metadata challenge");
  expect(resourceMetadataUrl.href).toBe(new URL("/.well-known/oauth-protected-resource/mcp", resource).href);
  await challenge.body?.cancel();

  const {
    authorizationServerUrl: issuer,
    authorizationServerMetadata,
    resourceMetadata,
  } = await discoverOAuthServerInfo(resource, { resourceMetadataUrl, fetchFn });

  const metadata = OAuthMetadataSchema.parse(authorizationServerMetadata);
  expect(resourceMetadata).toMatchObject({ resource: resource.href, authorization_servers: [resource.origin] });
  expect(metadata).toMatchObject({ issuer: resource.origin, code_challenge_methods_supported: ["S256"] });

  const clientInformation = await registerClient(issuer, {
    metadata,
    fetchFn,
    clientMetadata: {
      client_name: clientName,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });

  const parameters = { metadata, clientInformation, resource };

  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    ...parameters,
    redirectUrl: redirectUri,
    scope,
    state,
  });

  return { issuer, parameters, authorizationUrl, codeVerifier };
}

type Registration = Awaited<ReturnType<typeof register>>;

async function browserConsent(authorizationUrl: URL, fetchFn: FetchLike = fetch) {
  const page = await fetchFn(authorizationUrl, { redirect: "manual" });
  expect(page.status).toBe(200);
  expect(page.headers.get("content-type")).toContain("text/html");
  const cookie = required(page.headers.get("set-cookie")?.split(";", 1)[0], "browser binding cookie");
  let action: string | null = null;
  let requestId: string | null = null;
  await new HTMLRewriter()
    .on('form[method="post"]', {
      element(form) {
        action = form.getAttribute("action");
      },
    })
    .on('input[name="request_id"]', {
      element(input) {
        requestId = input.getAttribute("value");
      },
    })
    .transform(page)
    .text();
  const id = required<string>(requestId, "consent request ID");
  const endpoint = new URL(required<string>(action, "consent form action"), authorizationUrl);

  return {
    id,
    submit: (headers: HeadersInit = { Origin: authorizationUrl.origin, Cookie: cookie }) =>
      fetchFn(endpoint, { method: "POST", redirect: "manual", headers, body: new URLSearchParams({ request_id: id }) }),
  };
}

function codeExchange({ parameters, codeVerifier }: Registration, consent: Response) {
  expect(consent.status).toBe(303);
  const callback = new URL(required(consent.headers.get("location"), "OAuth callback"));
  expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);
  expect(callback.searchParams.get("state")).toBe(state);
  const authorizationCode = required(callback.searchParams.get("code"), "authorization code");

  return { ...parameters, authorizationCode, codeVerifier, redirectUri };
}

async function withMcpClient<A>(
  resource: URL,
  accessToken: string,
  run: (client: Client) => Promise<A>,
  fetchFn: FetchLike = fetch,
) {
  const client = new Client({ name: clientName, version: "1.0.0" });

  const transport = new StreamableHTTPClientTransport(resource, {
    fetch: fetchFn,
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });

  try {
    await client.connect(transport);

    return await run(client);
  } finally {
    await client.close();
  }
}

async function assertUnauthorized(resource: URL, accessToken: string) {
  const response = await fetch(resource, { headers: { Authorization: `Bearer ${accessToken}` } });
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  await response.body?.cancel();
}

function withWebhooks(check: WebhookCheck, timeoutMs = 200) {
  return async () => {
    const receiver = webhookReceiver();

    await withGateway(
      sqliteStorage(),
      async (gateway) => {
        const { resource } = await enableMcp(gateway.api);

        async function authorize(run: (client: Client, revoke: () => Promise<void>) => Promise<void>) {
          const registration = await register(resource);
          const consent = await browserConsent(registration.authorizationUrl);
          await gateway.api.manageExternalMcpAuthorization({ action: "approve", id: consent.id });
          const exchange = codeExchange(registration, await consent.submit());
          const tokens = await exchangeAuthorization(registration.issuer, exchange);

          const { clientInformation, metadata } = registration.parameters;
          const endpoint = required(metadata.revocation_endpoint, "revocation endpoint");
          const revoke = () => revokeClient(endpoint, clientInformation.client_id, resource, tokens.access_token);
          await withMcpClient(resource, tokens.access_token, (client) => run(client, revoke));
        }

        await authorize((client) => check({ gateway, client, receiver, authorize }));
      },
      undefined,
      { delivery: { ...receiver.options, timeoutMs } },
    );
  };
}

test("MCP webhook tools protect secrets and isolate grants", withWebhooks(checkWebhookTools, 10_000), 15_000);

test(
  "MCP webhooks deliver pending requests, final answers and turn outcomes",
  withWebhooks(checkWebhookLifecycle),
  15_000,
);

test("MCP webhooks combine thread filters and honor expiry on archive", withWebhooks(checkWebhookFilters), 15_000);

test("MCP webhooks retry transient errors and retire successful one-shots", withWebhooks(checkWebhookRetries), 15_000);

test("paired Desktop can manage the MCP listener over pinned TLS while a paired phone cannot", async () => {
  await withGateway(sqliteStorage(), async ({ api, core, runtime, secretsKey, userId }) => {
    const network = new NetworkAccess({ host, store: new ComputerStore(runtime, userId, secretsKey) });
    core.network = network;
    const unmount = mountMobileNetwork(core, network);

    try {
      await network.start();
      await api.updateNetworkAccess({ action: "set_enabled", enabled: true });
      const routes = core.mobile.networkRoutes();
      const { transport } = routedPinnedTransport(routes);
      const desktopInvite = await api.createDesktopPairing({});

      const desktopPair = await createClient(ui.DesktopPairingService, transport).exchangeDesktopPairing({
        code: desktopInvite.code,
        name: "Desktop",
        platform: "linux",
      });

      const phoneInvite = await api.createMobilePairing({});

      const phonePair = await createClient(ui.MobilePairingService, transport).exchangeMobilePairing({
        code: phoneInvite.code,
        name: "Phone",
        platform: "ios",
      });

      const desktop = createClient(ui.GatewayService, routedPinnedTransport(routes, desktopPair.deviceToken).transport);
      const phone = createClient(ui.GatewayService, routedPinnedTransport(routes, phonePair.deviceToken).transport);

      expect((await desktop.getClientCapabilities({})).methods).toContain("UpdateExternalMcp");
      expect((await phone.getClientCapabilities({})).methods).not.toContain("UpdateExternalMcp");
      const { settings } = await enableMcp(desktop);
      await expect(phone.updateExternalMcp({ ...settings, enabled: false })).rejects.toMatchObject({
        code: Code.PermissionDenied,
      });
      expect(await api.getExternalMcp({})).toMatchObject({ enabled: true, listening: true });
    } finally {
      unmount();
      await network.close();
    }
  });
}, 15_000);

async function runWorkflow(gateway: ScriptedTestGateway, client: Client) {
  const { api, workerId, worker } = gateway;
  const project = required((await api.createProject({ name: "Release project" })).project, "project");

  const workspace = required(
    (await api.createWorkspace({ projectId: project.id, workerId, rootPath: "/repo/release" })).workspace,
    "workspace",
  );

  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(
    expect.arrayContaining(["list_projects", "create_thread", "get_thread"]),
  );
  const projects = await client.callTool({ name: "list_projects" });
  expect(projects.structuredContent).toEqual({
    projects: expect.arrayContaining([
      expect.objectContaining({
        id: project.id,
        name: "Release project",
        workspaces: [expect.objectContaining({ id: workspace.id, workerId, rootPath: "/repo/release" })],
      }),
    ]),
  });
  const title = "Release checklist";
  const initialMessage = "orchestrate\n\nDraft a release checklist.";
  const settings = required((await api.getSettings({})).user, "owner settings");
  await api.updateUserSettings({
    expectedVersion: settings.version,
    threadDefaults: { permissionMode: PermissionMode.FULL_ACCESS },
  });

  const created = await client.callTool({
    name: "create_thread",
    arguments: {
      projectId: project.id,
      workspaceId: workspace.id,
      provider: "PROVIDER_CODEX",
      clientRequestId: Bun.randomUUIDv7(),
      title,
      initialMessage,
    },
  });

  const threadResult = Schema.decodeUnknownSync(
    Schema.Struct({ thread: Schema.Struct({ id: Schema.String, lastTurnStatus: Schema.optionalKey(Schema.String) }) }),
  );

  const { thread } = threadResult(created.structuredContent);
  expect(created.structuredContent).toMatchObject({ thread: { projectId: project.id, workerId, title } });

  const completed = await eventually(
    async () => {
      const current = await client.callTool({ name: "get_thread", arguments: { threadId: thread.id } });

      return threadResult(current.structuredContent).thread;
    },
    (current) => current.lastTurnStatus === "completed",
  );

  expect(completed).toMatchObject({ id: thread.id, lastTurnStatus: "completed" });
  expect(worker.inputs.get(thread.id)?.[0]).toStartWith(initialMessage + "\n\n[canopy] Lead the work.");
  expect(
    (await api.listThreads({ projectId: project.id })).threads.find((t) => t.id === thread.id)?.createdViaMcp,
  ).toBe(true);
  const history = await client.callTool({ name: "read_thread_history", arguments: { threadId: thread.id } });
  expect(history.isError).toBeUndefined();
  expect(history.structuredContent).toMatchObject({
    thread: { permissionMode: "PERMISSION_MODE_FULL_ACCESS", createdViaMcp: true },
    turns: [{ permissionMode: "PERMISSION_MODE_FULL_ACCESS", viaMcp: true, text: initialMessage }],
  });

  await api.updateProjectSettings({
    projectId: project.id,
    expectedVersion: 0n,
    threadDefaults: { permissionMode: PermissionMode.READ_ONLY },
  });
  const placement = { projectId: project.id, workspaceId: workspace.id, provider: Provider.CODEX };
  expect((await api.createThread({ ...placement, viaMcp: true })).thread).toMatchObject({
    permissionMode: PermissionMode.READ_ONLY,
    createdViaMcp: false,
  });
  expect((await api.createThread({ ...placement, permissionMode: PermissionMode.ASK })).thread?.permissionMode).toBe(
    PermissionMode.ASK,
  );

  await checkPermissionChange(gateway, client, thread.id, project.id);

  return project.id;
}

async function checkPermissionChange(
  gateway: ScriptedTestGateway,
  client: Client,
  threadId: string,
  projectId: string,
) {
  const { api, worker } = gateway;

  const change = (permissionMode: string) =>
    client.callTool({ name: "set_thread_permissions", arguments: { threadId, permissionMode } });

  expect((await change("PERMISSION_MODE_ASK")).structuredContent).toMatchObject({
    thread: { permissionMode: "PERMISSION_MODE_ASK" },
  });
  const denied = await change("PERMISSION_MODE_FULL_ACCESS");
  expect(denied).toMatchObject({
    isError: true,
    content: [{ type: "text", text: expect.stringContaining("exceed the project's effective thread default") }],
  });
  expect((await api.getThread({ threadId })).thread?.permissionMode).toBe(PermissionMode.ASK);

  worker.holdTurns = true;

  const { turn } = await api.sendMessage({
    threadId,
    text: "Check the release permissions.",
    viaMcp: true,
    clientRequestId: crypto.randomUUID(),
  });

  const turnId = required(turn?.id, "active turn ID");

  const started = await eventually(
    () => api.getThread({ threadId }),
    (result) => result.thread?.status === "running",
  );

  expect(started.thread?.status).toBe("running");
  expect(worker.turnModes.get(turnId)?.turn).toBe(PermissionMode.ASK);
  await checkMcpInteractions(gateway, client, threadId, turnId);
  await checkMcpMessages(gateway, client, threadId, turnId);

  const project = required(
    (await api.getSettings({})).projects.find((item) => item.projectId === projectId),
    "project settings",
  );

  await api.updateProjectSettings({ projectId, expectedVersion: project.version, threadDefaults: {} });
  expect((await change("PERMISSION_MODE_FULL_ACCESS")).structuredContent).toMatchObject({
    thread: { permissionMode: "PERMISSION_MODE_FULL_ACCESS" },
  });
  const history = await client.callTool({ name: "read_thread_history", arguments: { threadId } });
  expect(history.structuredContent).toMatchObject({
    thread: { permissionMode: "PERMISSION_MODE_FULL_ACCESS" },
    turns: expect.arrayContaining([expect.objectContaining({ id: turnId, permissionMode: "PERMISSION_MODE_ASK" })]),
  });
  worker.holdTurns = false;
  worker.finish(threadId, turnId);

  const completed = await eventually(
    () => api.getThread({ threadId }),
    (result) => result.thread?.status === "idle",
  );

  expect(completed.thread?.status).toBe("idle");
}

async function exhaustRegistration(endpoint: string) {
  // Use invalid registrations to fill the public budget without creating clients or pending grants.
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = await fetch(endpoint, { method: "POST" });
    await response.body?.cancel();

    if (response.status === 429) return;
    expect(response.status).toBe(400);
  }

  throw new Error("Dynamic registration did not reach its request limit");
}

test("advertises the reverse proxy HTTPS endpoint independently of the local listener port", async () => {
  await withGateway(sqliteStorage(), async ({ api }) => {
    const origin = "https://mcp.example.com";
    const status = await api.updateExternalMcp({ enabled: true, exposure: "proxy", origin, port: 0 });
    expect(status).toMatchObject({
      listening: true,
      listenHost: host,
      portAutomatic: true,
      endpointUrl: "https://mcp.example.com/mcp",
    });
    expect(status.port).toBeGreaterThan(1023);
  });
});

test("authorizes a public MCP client, runs a workflow and refreshes the durable grant after restart", async () => {
  const storage = sqliteStorage();

  const opened = await withGateway(storage, async (gateway) => {
    const { api, workerId, workerCredential } = gateway;
    expect(await api.getExternalMcp({})).toMatchObject({ supported: true, enabled: false, listening: false });
    const { resource } = await enableMcp(api);
    const registration = await register(resource);
    const consent = await browserConsent(registration.authorizationUrl);
    const clientId = registration.parameters.clientInformation.client_id;
    expect((await api.getExternalMcp({})).pending).toMatchObject([
      { id: consent.id, clientId, clientName, redirectUri },
    ]);
    await api.manageExternalMcpAuthorization({ action: "approve", id: consent.id });
    const tokens = await exchangeAuthorization(registration.issuer, codeExchange(registration, await consent.submit()));
    const { applications } = await api.getExternalMcp({});
    expect(applications).toMatchObject([{ clientId, clientName, redirectUri }]);
    const grant = required(applications[0], "application grant");
    const projectId = await withMcpClient(resource, tokens.access_token, (client) => runWorkflow(gateway, client));

    return { resource, registration, tokens, grant, projectId, workerId, workerCredential };
  });

  await withGateway(
    storage,
    async ({ api }) => {
      const { registration, resource, tokens, grant, projectId } = opened;
      expect(await api.getExternalMcp({})).toMatchObject({
        enabled: true,
        listening: true,
        endpointUrl: resource.href,
        applications: [expect.objectContaining({ id: grant.id, clientId: grant.clientId })],
      });
      const { issuer, parameters } = registration;
      await exhaustRegistration(required(parameters.metadata.registration_endpoint, "registration endpoint"));

      const refreshed = await refreshAuthorization(issuer, {
        ...parameters,
        refreshToken: required(tokens.refresh_token, "refresh token"),
      });

      expect(refreshed.access_token).not.toBe(tokens.access_token);
      expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
      await withMcpClient(resource, refreshed.access_token, async (client) => {
        const projects = await client.callTool({ name: "list_projects" });
        expect(projects.structuredContent).toMatchObject({
          projects: expect.arrayContaining([expect.objectContaining({ id: projectId })]),
        });
      });

      const revoked = await fetch(required(parameters.metadata.revocation_endpoint, "revocation endpoint"), {
        method: "POST",
        body: new URLSearchParams({
          client_id: parameters.clientInformation.client_id,
          token: required(refreshed.refresh_token, "rotated refresh token"),
          resource: resource.href,
        }),
      });

      expect(revoked.status).toBe(200);
      await assertUnauthorized(resource, refreshed.access_token);
      expect((await api.getExternalMcp({})).applications).toEqual([]);
    },
    opened,
  );
}, 30_000);

test("enforces owner consent, browser and token binding, and keeps grant administration private", async () => {
  await withGateway(sqliteStorage(), async ({ api, grpcUrl }) => {
    const { settings, resource } = await enableMcp(api);
    const registration = await register(resource);
    const consent = await browserConsent(registration.authorizationUrl);
    const pending = await consent.submit();
    expect(pending.status).toBe(409);
    expect(pending.headers.has("location")).toBe(false);
    await pending.body?.cancel();
    await api.manageExternalMcpAuthorization({ action: "approve", id: consent.id });
    const missingCookie = await consent.submit({ Origin: resource.origin });
    expect(missingCookie.status).toBe(400);
    expect(missingCookie.headers.has("location")).toBe(false);
    await missingCookie.body?.cancel();

    const { issuer, parameters } = registration;
    const exchange = codeExchange(registration, await consent.submit());
    await expect(
      exchangeAuthorization(issuer, { ...exchange, resource: new URL("/other", resource) }),
    ).rejects.toBeInstanceOf(InvalidTargetError);
    await expect(
      exchangeAuthorization(issuer, { ...exchange, codeVerifier: randomBytes(32).toString("base64url") }),
    ).rejects.toBeInstanceOf(InvalidGrantError);
    const tokens = await exchangeAuthorization(issuer, exchange);
    const { id } = required((await api.getExternalMcp({})).applications[0], "application grant");

    await withMcpClient(resource, tokens.access_token, async (client) => {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).not.toContain("manage_external_mcp_authorization");

      const admin = await client.callTool({
        name: "manage_external_mcp_authorization",
        arguments: { action: "revoke", id },
      });

      expect(admin).toMatchObject({
        isError: true,
        content: [{ type: "text", text: expect.stringContaining("This Canopy tool is unavailable") }],
      });
    });

    const externalApi = createClient(
      ui.GatewayService,
      createGrpcTransport({
        baseUrl: grpcUrl,
        interceptors: [
          (next) => (request) => (request.header.set("authorization", `Bearer ${tokens.access_token}`), next(request)),
        ],
      }),
    );

    await expect(externalApi.manageExternalMcpAuthorization({ action: "revoke", id })).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });

    expect((await api.getExternalMcp({})).applications).toMatchObject([{ id }]);
    expect((await api.manageExternalMcpAuthorization({ action: "revoke", id })).applications).toEqual([]);
    await assertUnauthorized(resource, tokens.access_token);
    await expect(
      refreshAuthorization(issuer, { ...parameters, refreshToken: required(tokens.refresh_token, "refresh token") }),
    ).rejects.toBeInstanceOf(InvalidGrantError);
    expect(await api.updateExternalMcp({ ...settings, enabled: false })).toMatchObject({
      enabled: false,
      listening: false,
    });
    await expect(fetch(resource)).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });
}, 30_000);

const tailnetHost = "mcp.example-tailnet.ts.net";

type ServeConfig = Required<Pick<FakeServe, "TCP" | "Web">>;

const serveRoot = (target: string) => ({ Handlers: { "/": { Proxy: target } } });

const foreignServe: ServeConfig = {
  TCP: { "443": { HTTPS: true }, "8448": { TCPForward: "127.0.0.1:31000" } },
  Web: { [`${tailnetHost}:443`]: serveRoot("http://127.0.0.1:32000") },
};

function fakeMcpTailscale() {
  let config = structuredClone(foreignServe);
  let takeover: { config: ServeConfig; refreshed: boolean } | undefined;
  const mutations: string[][] = [];
  const snapshot = parseStatus(JSON.stringify(statusJson({ dnsName: tailnetHost })));
  const read = () => Promise.resolve(snapshot);

  function refresh() {
    if (takeover) takeover.refreshed = true;

    return read();
  }

  function run(args: readonly string[]) {
    if (args.join(" ") === "serve status --json") {
      const stdout = JSON.stringify(config);

      // The preflight sees the old snapshot. The next status call sees the external write.
      if (takeover?.refreshed) {
        config = takeover.config;
        takeover = undefined;
      }

      return Promise.resolve({ ok: true, stdout, stderr: "" });
    }

    mutations.push([...args]);

    const httpsArg = required(
      args.find((arg) => /^--https=\d+$/.test(arg)),
      "Serve HTTPS argument",
    );

    const port = httpsArg.slice("--https=".length);
    const authority = `${tailnetHost}:${port}`;

    if (args.at(-1) === "off") {
      if (args.includes("--set-path=/")) {
        expect(args).toEqual(["serve", httpsArg, "--set-path=/", "off"]);
        delete config.Web[authority]?.Handlers["/"];

        if (Object.keys(config.Web[authority]?.Handlers ?? {}).length)
          return Promise.resolve({ ok: true, stdout: "", stderr: "" });
      } else {
        expect(args).toEqual(["serve", httpsArg, "off"]);
      }

      delete config.Web[authority];
      delete config.TCP[port];
    } else {
      const target = required(args.at(-1), "Serve target argument");
      expect(args).toEqual(["serve", "--bg", "--yes", httpsArg, target]);
      config.TCP[port] = { HTTPS: true };
      config.Web[authority] = {
        Handlers: { ...config.Web[authority]?.Handlers, "/": { Proxy: target } },
      };
    }

    return Promise.resolve({ ok: true, stdout: "", stderr: "" });
  }

  return {
    client: { snapshot, read, refresh, cli: "fake-tailscale", run },
    get serve() {
      return structuredClone(config);
    },
    set serve(next: ServeConfig) {
      config = structuredClone(next);
    },
    takeOverAfterPreflight(next: ServeConfig) {
      takeover = { config: structuredClone(next), refreshed: false };
    },
    mutations,
  };
}

function fetchThroughServe(fake: ReturnType<typeof fakeMcpTailscale>, resource: URL): FetchLike {
  return (input, init) => {
    const url = new URL(input);
    expect(url.origin).toBe(resource.origin);
    const mapping = fake.serve.Web[`${url.hostname}:${url.port || 443}`];
    const target = new URL(required(mapping?.Handlers["/"]?.Proxy, "Serve loopback target"));
    expect(target.hostname).toBe(host);
    target.pathname = url.pathname;
    target.search = url.search;
    const headers = new Headers(init?.headers);
    headers.set("host", url.host);

    return fetch(target, { ...init, headers });
  };
}

function serveStatus(api: ScriptedTestGateway["api"], state: "on" | "error" | "off") {
  return eventually(
    () => api.getExternalMcp({}),
    (status) => status.tailscale?.state === state,
  );
}

test("restores a missing automatic Serve mapping at the same endpoint and preserves the OAuth grant across restart", async () => {
  const storage = sqliteStorage();
  const fake = fakeMcpTailscale();
  const options = { tailscale: fake.client, pollMs: 30, host: "127.0.0.2" };
  const request = { enabled: true, exposure: "tailscale", port: 0, tailscalePort: 0 };
  const origin = `https://${tailnetHost}:8449`;
  const resource = new URL("/mcp", origin);
  const throughServe = fetchThroughServe(fake, resource);

  const published = {
    enabled: true,
    exposure: "tailscale",
    listening: true,
    listenHost: host,
    portAutomatic: true,
    origin,
    endpointUrl: resource.href,
    tailscale: { state: "on", port: 8449, portAutomatic: true, url: origin },
  };

  const opened = await withGateway(
    storage,
    async ({ api, workerId, workerCredential }) => {
      await api.updateExternalMcp(request);

      const initial = await serveStatus(api, "on");
      expect(initial).toMatchObject(published);
      expect(initial.port).toBeGreaterThan(1023);

      const target = `http://${host}:${initial.port}`;
      const ownMapping = `${tailnetHost}:8449`;

      const configured = {
        TCP: { ...foreignServe.TCP, "8449": { HTTPS: true } },
        Web: { ...foreignServe.Web, [ownMapping]: serveRoot(target) },
      };

      expect(fake.serve).toEqual(configured);

      const registration = await register(resource, throughServe);
      const consent = await browserConsent(registration.authorizationUrl, throughServe);
      await api.manageExternalMcpAuthorization({ action: "approve", id: consent.id });

      const tokens = await exchangeAuthorization(registration.issuer, {
        ...codeExchange(registration, await consent.submit()),
        fetchFn: throughServe,
      });

      const grant = required((await api.getExternalMcp({})).applications[0], "tailnet grant");
      const applications = [{ id: grant.id, clientId: registration.parameters.clientInformation.client_id }];
      fake.serve = foreignServe;

      const restored = await eventually(
        () => Promise.resolve(fake.serve),
        (config) => config.Web[ownMapping]?.Handlers["/"]?.Proxy === target,
      );

      expect(restored).toEqual(configured);
      expect(await api.getExternalMcp({})).toMatchObject({ ...published, port: initial.port, applications });

      return { workerId, workerCredential, tokens, applications, port: initial.port, configured, ownMapping };
    },
    undefined,
    options,
  );

  const occupied = Bun.serve({ hostname: host, port: opened.port, fetch: () => new Response(null, { status: 404 }) });

  try {
    await withGateway(
      storage,
      async ({ api }) => {
        const restarted = await serveStatus(api, "on");
        expect(restarted).toMatchObject({ ...published, applications: opened.applications });
        expect(restarted.port).not.toBe(opened.port);
        expect(fake.serve).toEqual({
          ...opened.configured,
          Web: { ...opened.configured.Web, [opened.ownMapping]: serveRoot(`http://${host}:${restarted.port}`) },
        });
        await withMcpClient(
          resource,
          opened.tokens.access_token,
          async (client) => {
            const { tools } = await client.listTools();
            expect(tools.map((tool) => tool.name)).toContain("list_projects");
          },
          throughServe,
        );

        expect(await api.updateExternalMcp({ ...request, enabled: false })).toMatchObject({
          enabled: false,
          listening: false,
        });
        expect(await serveStatus(api, "off")).toMatchObject({ applications: opened.applications });
        expect(fake.serve).toEqual(foreignServe);
      },
      opened,
      options,
    );
  } finally {
    await occupied.stop(true);
  }
}, 30_000);

test("reports drift on a manually selected Serve port and leaves the replacement entry untouched", async () => {
  const fake = fakeMcpTailscale();
  const options = { tailscale: fake.client, pollMs: 30 };
  const request = { enabled: true, exposure: "tailscale", port: 0, tailscalePort: 9443 };
  const origin = `https://${tailnetHost}:9443`;

  const drifted = await withGateway(
    sqliteStorage(),
    async ({ api }) => {
      await api.updateExternalMcp(request);

      const initial = await serveStatus(api, "on");
      expect(initial).toMatchObject({
        origin,
        endpointUrl: `${origin}/mcp`,
        listening: true,
        tailscale: { state: "on", port: 9443, portAutomatic: false },
      });

      const replacement = {
        TCP: { ...foreignServe.TCP, "9443": { HTTPS: true } },
        Web: { ...foreignServe.Web, [`${tailnetHost}:9443`]: serveRoot("http://127.0.0.1:31001") },
      };

      const mutations = fake.mutations.length;
      fake.serve = replacement;

      const drift = await serveStatus(api, "error");
      expect(drift).toMatchObject({
        enabled: true,
        origin,
        tailscale: { state: "error", port: 9443, portAutomatic: false, error: expect.stringContaining("9443") },
      });
      expect(fake.serve).toEqual(replacement);

      expect(await api.updateExternalMcp({ ...request, enabled: false })).toMatchObject({
        enabled: false,
        listening: false,
      });

      return { replacement, count: mutations };
    },
    undefined,
    options,
  );

  expect(fake.serve).toEqual(drifted.replacement);
  expect(fake.mutations).toHaveLength(drifted.count);
}, 15_000);

test("refuses to install Serve when another entry appears after the free-port preflight", async () => {
  const fake = fakeMcpTailscale();

  const replacement = {
    TCP: { ...foreignServe.TCP, "9443": { HTTPS: true } },
    Web: { ...foreignServe.Web, [`${tailnetHost}:9443`]: serveRoot("http://127.0.0.1:31001") },
  };

  fake.takeOverAfterPreflight(replacement);
  await withGateway(
    sqliteStorage(),
    async ({ api }) => {
      await api.updateExternalMcp({ enabled: true, exposure: "tailscale", port: 0, tailscalePort: 9443 });

      const status = await serveStatus(api, "error");
      expect(status).toMatchObject({
        enabled: true,
        tailscale: { state: "error", port: 9443, error: expect.stringContaining("already used") },
      });
    },
    undefined,
    { tailscale: fake.client, pollMs: 30 },
  );

  expect(fake.serve).toEqual(replacement);
  expect(fake.mutations).toEqual([]);
}, 15_000);
