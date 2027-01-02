import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Provider, ui } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { routedPinnedTransport } from "@canopy/transport";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { externalMcpApi } from "../../apps/gateway/src/external-mcp/bridge.ts";
import { ExternalMcpService } from "../../apps/gateway/src/external-mcp/service.ts";
import { createExternalMcpStore } from "../../apps/gateway/src/external-mcp/store.ts";
import { WebhookService } from "../../apps/gateway/src/external-mcp/webhooks/service.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { webhookReceiver } from "./support/external-mcp-webhooks.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const makeTemp = tempDirs();
const host = "127.0.0.1";
const origin = "https://8.8.8.8";

// Keep any accidentally returned credential out of the failure report.
async function invalidRequest(request: Promise<ui.ManageWebhooksResponse>) {
  try {
    await request;
  } catch (error) {
    if (!(error instanceof ConnectError)) throw error;
    expect(error.code).toBe(Code.InvalidArgument);

    return error.rawMessage;
  }

  throw new Error("The gateway accepted an invalid webhook request");
}

async function withGateway(
  run: (
    gateway: ScriptedTestGateway,
    receiver: ReturnType<typeof webhookReceiver>,
    service: ExternalMcpService,
  ) => Promise<void>,
) {
  const file = join(makeTemp("canopy-webhook-admin-"), "gateway.sqlite");
  const gateway = await openScriptedSqliteTestGateway(file, randomBytes(32), {});
  const { core, runtime, userId: ownerId, secretsKey } = gateway;
  const receiver = webhookReceiver();

  const service = new ExternalMcpService({
    ownerId,
    host,
    store: createExternalMcpStore(runtime),
    api: externalMcpApi(core, (next) => next),
    webhooks: new WebhookService({ runtime, ownerId, secretsKey, send: receiver.options.send }),
    accepting: () => true,
  });

  core[coreState].externalMcp = service;

  try {
    await service.start();
    await run(gateway, receiver, service);
  } finally {
    try {
      await service.close();
    } finally {
      await gateway.close();
    }
  }
}

test("only owner web and paired desktop clients can administer webhooks on either RPC path", async () => {
  await withGateway(async ({ api, core, runtime, userId, secretsKey }, _receiver, service) => {
    const network = new NetworkAccess({ host, store: new ComputerStore(runtime, userId, secretsKey) });
    core.network = network;
    const unmount = mountMobileNetwork(core, network);

    try {
      await network.start();
      await api.updateNetworkAccess({ action: "set_enabled", enabled: true });
      const routes = core.mobile.networkRoutes();
      const { transport } = routedPinnedTransport(routes);

      const desktop = await createClient(ui.DesktopPairingService, transport).exchangeDesktopPairing({
        code: (await api.createDesktopPairing({})).code,
        name: "Desktop",
        platform: "linux",
      });

      const phone = await createClient(ui.MobilePairingService, transport).exchangeMobilePairing({
        code: (await api.createMobilePairing({})).code,
        name: "Phone",
        platform: "ios",
      });

      const desktopTransport = routedPinnedTransport(routes, desktop.deviceToken).transport;
      const phoneTransport = routedPinnedTransport(routes, phone.deviceToken).transport;
      const desktopApi = createClient(ui.GatewayService, desktopTransport);
      const phoneApi = createClient(ui.GatewayService, phoneTransport);

      expect((await api.getClientCapabilities({})).methods).toContain("ManageWebhooks");
      expect((await desktopApi.getClientCapabilities({})).methods).toContain("ManageWebhooks");
      expect((await phoneApi.getClientCapabilities({})).methods).not.toContain("ManageWebhooks");

      const { webhook } = await createClient(ui.ConnectorService, desktopTransport).manageWebhooks({
        action: "create",
        name: "Desktop",
        url: origin + "/desktop",
        events: ["turn.completed"],
        authType: "none",
      });

      if (!webhook) throw new Error("Missing desktop webhook");
      const list = { action: "list" };
      const denied = { code: Code.PermissionDenied };
      await expect(phoneApi.manageWebhooks(list)).rejects.toMatchObject(denied);
      await expect(
        createClient(ui.ConnectorService, phoneTransport).manageWebhooks({
          action: "delete",
          webhookId: webhook.id,
        }),
      ).rejects.toMatchObject(denied);
      await expect(createClient(ui.GatewayService, service.options.api).manageWebhooks(list)).rejects.toMatchObject(
        denied,
      );
      expect((await api.manageWebhooks(list)).webhooks.map((entry) => entry.id)).toEqual([webhook.id]);
    } finally {
      unmount();
      await network.close();
    }
  });
}, 15_000);

test("an owner webhook delivers and records receipts with MCP off, including after a partial edit and rotation", async () => {
  await withGateway(async ({ api, workerId }, receiver) => {
    expect(await api.getExternalMcp({})).toMatchObject({ enabled: false, listening: false });
    const { project } = await api.createProject({ name: "Events" });

    if (!project) throw new Error("Missing project");
    const { workspace } = await api.createWorkspace({ projectId: project.id, workerId, rootPath: "/repo/events" });

    if (!workspace) throw new Error("Missing workspace");

    const { thread } = await api.createThread({
      projectId: project.id,
      workspaceId: workspace.id,
      provider: Provider.CODEX,
    });

    if (!thread) throw new Error("Missing thread");
    const privateKey = crypto.randomUUID();
    const url = origin + "/private?key=" + privateKey;
    const events = ["thread.archived"];
    const filters = { createdByMcp: false, projectIds: [project.id], providers: ["codex"] };
    const expiresAt = "2099-01-02T03:04:05.000Z";

    const created = await api.manageWebhooks({
      action: "create",
      name: "Archives",
      url,
      events,
      filters,
      expiresAt,
      enabled: false,
      oneShot: true,
      signatureHeader: "X-Owner-Signature",
    });

    if (!created.webhook) throw new Error("Missing owner webhook");
    const webhookId = created.webhook.id;
    expect(created.secret.length).toBeGreaterThan(0);
    expect(JSON.stringify(created).includes(privateKey)).toBe(false);
    expect(created.webhook).toMatchObject({
      enabled: false,
      urlOrigin: origin,
      createdViaMcp: false,
      mcpActive: false,
      authType: "hmac_sha256",
      filters,
      expiresAt,
    });

    const updated = await api.manageWebhooks({ action: "update", webhookId, enabled: true, events: [], expiresAt: "" });
    expect(updated.webhook).toMatchObject({ enabled: true, events, filters, oneShot: true, expiresAt: "" });
    expect(updated.secret.length).toBe(0);
    const probe = await api.manageWebhooks({ action: "test", webhookId });
    expect(probe.test).toMatchObject({ event: "webhook.test", attemptCount: 1, statusCode: 204 });
    expect(receiver.requests[0]?.secret === created.secret).toBe(true);

    await invalidRequest(api.manageWebhooks({ action: "rotate" }));
    const rotated = await api.manageWebhooks({ action: "rotate", webhookId });
    expect(rotated.webhook).toMatchObject({ id: webhookId, enabled: true, oneShot: true });
    expect(rotated.secret.length).toBeGreaterThan(0);
    expect(rotated.secret === created.secret).toBe(false);
    await api.setThreadArchived({ threadId: thread.id, archived: true });

    const logs = await eventually(
      () => api.manageWebhooks({ action: "logs", webhookId }),
      (response) => response.deliveries[0]?.event === "thread.archived",
    );

    expect(logs.deliveries).toMatchObject([
      { event: "thread.archived", statusCode: 204, attemptCount: 1, error: "" },
      { id: probe.test?.id, event: "webhook.test", statusCode: 204 },
    ]);
    expect(receiver.payload(1)).toMatchObject({ id: logs.deliveries[0]?.id, thread: { id: thread.id } });
    expect(receiver.requests[1]?.secret === rotated.secret).toBe(true);
    expect(receiver.requests[1]?.url === url).toBe(true);
    expect(receiver.requests[1]?.signatureHeader).toBe("X-Owner-Signature");
    const listed = await api.manageWebhooks({ action: "list" });
    expect(listed.webhooks).toMatchObject([{ id: webhookId, enabled: false, recentDelivery: logs.deliveries[0] }]);
    const wire = JSON.stringify([updated, probe, logs, listed]);

    for (const value of [privateKey, created.secret, rotated.secret]) expect(wire.includes(value)).toBe(false);
    await api.manageWebhooks({ action: "delete", webhookId });
    expect((await api.manageWebhooks({ action: "list" })).webhooks).toEqual([]);
    await invalidRequest(api.manageWebhooks({ action: "logs", webhookId }));
  });
}, 15_000);

test("changing authentication generates a fresh key and a new bearer destination cannot inherit the old token", async () => {
  await withGateway(async ({ api }, receiver) => {
    const secret = crypto.randomUUID();
    const url = origin + "/initial";

    const created = await api.manageWebhooks({
      action: "create",
      name: "Releases",
      url,
      events: ["turn.failed"],
      secret,
      filters: { createdByMcp: true },
      oneShot: true,
    });

    if (!created.webhook) throw new Error("Missing owner webhook");
    expect(created.secret.length).toBe(0);
    expect(JSON.stringify(created).includes(secret)).toBe(false);
    const webhookId = created.webhook.id;
    const change = { action: "update", webhookId };
    const bearer = await api.manageWebhooks({ ...change, authType: "bearer", filters: {}, oneShot: false });
    expect(bearer.secret.length).toBeGreaterThan(0);
    expect(bearer.secret === secret).toBe(false);
    expect(bearer.webhook).toMatchObject({ authType: "bearer", oneShot: false });
    expect(bearer.webhook?.filters?.createdByMcp).toBeUndefined();
    const destination = origin + "/new";
    const reason = await invalidRequest(api.manageWebhooks({ ...change, url: destination }));
    expect(reason.includes("bearer token")).toBe(true);
    await api.manageWebhooks({ action: "test", webhookId });
    expect(receiver.requests[0]?.url).toBe(url);
    expect(receiver.requests[0]?.authType).toBe("bearer");
    expect(receiver.requests[0]?.secret === bearer.secret).toBe(true);
    const token = crypto.randomUUID();
    const moved = await api.manageWebhooks({ ...change, url: destination, secret: token });
    expect(JSON.stringify(moved).includes(token)).toBe(false);
    await api.manageWebhooks({ action: "test", webhookId });
    expect(receiver.requests[1]?.url).toBe(destination);
    expect(receiver.requests[1]?.secret === token).toBe(true);
  });
}, 15_000);

test("the owner can edit a paused MCP subscription without granting it access to owner webhooks", async () => {
  await withGateway(async ({ api, userId }, receiver, { options: { store, webhooks } }) => {
    const issuer = "https://gateway.example.test";
    const settings = { origin: issuer, exposure: "proxy", port: 0 };
    await api.updateExternalMcp({ ...settings, enabled: true });

    const scope = { ownerId: userId, issuer, now: Date.now() };
    const redirectUri = "https://client.example.test/callback";
    const client = await store.registerClient({ ...scope, redirectUris: [redirectUri] });

    if (!client) throw new Error("Missing MCP client");

    const claims = {
      ...scope,
      clientId: client.clientId,
      redirectUri,
      resource: issuer + "/mcp",
      codeChallenge: "K".repeat(43),
    };

    const browserBinding = "B".repeat(43);
    const pending = await store.createAuthorization({ ...claims, browserBinding, scope: "canopy:control" });

    if (!pending) throw new Error("Missing MCP authorization");
    const { authorizationId } = pending;
    await api.manageExternalMcpAuthorization({ action: "approve", id: authorizationId });
    const continuation = await store.continueAuthorization({ ...scope, authorizationId, browserBinding });

    if (!continuation) throw new Error("Missing MCP authorization code");
    await store.exchangeCode({ ...claims, code: continuation.code });
    const [grant] = await store.listGrants(scope);

    if (!grant) throw new Error("Missing MCP grant");
    const access = { issuer, grantId: grant.grantId };

    const { webhook } = await api.manageWebhooks({
      action: "create",
      name: "Owner",
      url: origin + "/owner",
      events: ["turn.completed"],
      authType: "none",
    });

    if (!webhook) throw new Error("Missing owner webhook");
    await webhooks.create(
      access,
      {
        name: "Client",
        url: origin + "/client",
        events: ["turn.failed"],
        authType: "none",
      },
      new AbortController().signal,
    );
    const scoped = await webhooks.list(access);
    expect(scoped.webhooks.map((entry) => entry["name"])).toEqual(["Client"]);

    const { webhooks: all } = await api.manageWebhooks({ action: "list" });
    expect(all.length).toBe(2);
    const managed = all.find((item) => item.createdViaMcp);

    if (!managed) throw new Error("Missing MCP webhook");
    expect(managed).toMatchObject({ createdBy: client.clientId, mcpActive: true });
    const webhookId = managed.id;
    await api.updateExternalMcp({ ...settings, enabled: false });
    const changed = await api.manageWebhooks({ action: "update", webhookId, name: "Edited" });
    expect(changed.webhook).toMatchObject({ createdViaMcp: true, mcpActive: false, name: "Edited" });
    await invalidRequest(api.manageWebhooks({ action: "test", webhookId }));
    await api.manageWebhooks({ action: "test", webhookId: webhook.id });
    expect(receiver.requests.map((request) => request.url)).toEqual([origin + "/owner"]);
    await api.manageExternalMcpAuthorization({ action: "revoke", id: grant.grantId });
    expect((await api.manageWebhooks({ action: "list" })).webhooks.map((entry) => entry.id)).toEqual([webhook.id]);
  });
}, 15_000);
