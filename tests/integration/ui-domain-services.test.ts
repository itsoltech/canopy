import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, type Client, type ConnectRouter, type Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { ui } from "@canopy/contracts";
import { startGrpcServer, type RunningGrpcServer } from "@canopy/transport";
import { uiDomainClients, uiServiceFallback, type UiDomainClients } from "@canopy/client-state/ui-services";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { rpcSnapshot } from "../../apps/gateway/src/diagnostics/snapshot.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { routedMobileClient } from "../../apps/mobile/src/api/routes.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { SERVICE_TOKEN, type ScriptedTestGateway } from "./support/gateway.ts";
import { nodePinnedTransport } from "./support/phone.ts";

const codeOf = (call: Promise<unknown>) =>
  call.then(
    () => undefined,
    (cause: unknown) => ConnectError.from(cause).code,
  );

/** A result or the public error, so a domain path can be compared with GatewayService's answer. */
const settle = (call: Promise<unknown>) =>
  call.then(
    (value) => ({ value }),
    (cause: unknown) => {
      const error = ConnectError.from(cause);

      return { code: error.code, message: error.rawMessage };
    },
  );

/** The first message or the public error of a server stream. */
async function settleStream(messages: AsyncIterable<unknown>) {
  try {
    for await (const value of messages) return { value };

    return {};
  } catch (cause) {
    const error = ConnectError.from(cause);

    return { code: error.code, message: error.rawMessage };
  }
}

/** GatewayService's client in the domain clients' shape: the expected answer of every domain call. */
const viaGateway = (api: Client<typeof ui.GatewayService>): UiDomainClients => ({
  bots: api,
  github: api,
  diagnostics: api,
  computers: api,
  connectors: api,
  threads: api,
});

/** One cheap read per domain service, settled. */
const reads = (domains: UiDomainClients) =>
  Promise.all(
    [
      domains.bots.listBots({}),
      domains.github.listGitHubAccounts({}),
      domains.diagnostics.getDiagnosticsGrants({}),
      domains.computers.getComputers({}),
      domains.connectors.listConnectors({}),
      domains.threads.listThreads({}),
    ].map(settle),
  );

const refusedAll = (code: Code) => Array(ui.DOMAIN_SERVICES.length).fill(expect.objectContaining({ code }));

const LOG_SOURCE = { session: "a".repeat(43), sources: ["gateway"] };

/** Domain clients without a fallback: every call takes its own domain path. */
function processDomains(url: string, token?: string) {
  return uiDomainClients(
    createGrpcTransport({
      baseUrl: url,
      interceptors: [
        (next) => (request) => {
          if (token) request.header.set("authorization", `Bearer ${token}`);

          return next(request);
        },
      ],
    }),
  );
}

describe("domain UI services on the process and Network access listeners", () => {
  let gw: ScriptedTestGateway;
  let network: NetworkAccess;
  let unmount: () => void;
  const paths: string[] = [];
  const pinned = nodePinnedTransport();

  // The phone's real pinned client; recorded paths show which service each call reached.
  const phone = (token?: string) =>
    routedMobileClient({
      connection: gw.core.mobile.networkRoutes(),
      ...(token && { token }),
      transport: {
        ...pinned,
        fetch: (input, init, fingerprint) => {
          paths.push(new URL(input).pathname);

          return pinned.fetch(input, init, fingerprint);
        },
      },
    });

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ diagnostics: true });
    network = new NetworkAccess({
      store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
      host: "127.0.0.1",
    });
    gw.core.network = network;
    unmount = mountMobileNetwork(gw.core, network);
    await network.start();
    await network.update(create(ui.UpdateNetworkAccessRequestSchema, { action: "set_enabled", enabled: true }));
  }, 60_000);

  afterAll(async () => {
    unmount?.();
    await network?.close();
    await gw?.close();
  }, 15_000);

  test("the process listener serves each domain service with GatewayService's handlers and diagnostics", async () => {
    const domains = processDomains(gw.grpcUrl, SERVICE_TOKEN);
    const expected = await reads(viaGateway(gw.api));

    // Handlers answer on both paths (a server gateway refuses linked computers itself), never authentication.
    expect(expected.filter((result) => "value" in result)).toHaveLength(ui.DOMAIN_SERVICES.length - 1);
    expect(await reads(domains)).toEqual(expected);

    // Routing: an id of an unknown linked computer is refused the same way on both paths.
    const remote = { threadId: `c-${randomUUID()}:${randomUUID()}` };
    const routed = await codeOf(gw.api.getThread(remote));
    expect(routed).toBeDefined();
    expect(await codeOf(domains.threads.getThread(remote))).toBe(routed);

    // Module work: with bots turned off, a domain call is refused before its handler, like GatewayService.
    const { user } = await gw.api.getSettings({});
    await gw.api.updateUserSettings({ expectedVersion: user!.version, modules: { enabled: ["threads"] } });

    try {
      const bot = { configuration: { name: "Off" } };
      const refused = await gw.api.createBot(bot).catch((cause: unknown) => ConnectError.from(cause));
      expect(refused).toMatchObject({ code: Code.FailedPrecondition });
      expect(await domains.bots.createBot(bot).catch((cause: unknown) => ConnectError.from(cause))).toEqual(refused);
    } finally {
      const { user: current } = await gw.api.getSettings({});
      await gw.api.updateUserSettings({ expectedVersion: current!.version, modules: { enabled: ["threads", "bots"] } });
    }

    // Diagnostics: a domain call is one more call of the GatewayService method, never a series of its own.
    const started = (name: string) =>
      rpcSnapshot(gw.core.diagnostics.collector, 15)
        .calls.filter((call) => call.method === name)
        .reduce((sum, call) => sum + call.started, 0n);

    const before = started(`${ui.GatewayService.typeName}/ListConnectors`);
    await domains.connectors.listConnectors({});
    expect(started(`${ui.GatewayService.typeName}/ListConnectors`)).toBe(before + 1n);

    const names = rpcSnapshot(gw.core.diagnostics.collector, 15).calls.map((call) => call.method);
    expect(names.filter((name) => ui.DOMAIN_SERVICES.some((service) => name.startsWith(service.typeName)))).toEqual([]);
  }, 30_000);

  test("the process listener refuses every domain service without the service token", async () => {
    for (const token of [undefined, "x".repeat(48)])
      expect(await reads(processDomains(gw.grpcUrl, token))).toEqual(refusedAll(Code.Unauthenticated));

    // The BFF actor passes local-service-only policy on every path: the handler itself answers.
    const watch = await settleStream(gw.api.watchDiagnosticsLogSource(LOG_SOURCE));
    expect(watch).not.toMatchObject({ code: Code.PermissionDenied });
    expect(
      await settleStream(processDomains(gw.grpcUrl, SERVICE_TOKEN).diagnostics.watchDiagnosticsLogSource(LOG_SOURCE)),
    ).toEqual(watch);
  }, 30_000);

  test("Network access accepts only live device tokens and keeps local-service-only methods local", async () => {
    const pairing = await gw.api.createMobilePairing({});

    const paired = await phone().pairing.exchangeMobilePairing({
      code: pairing.code,
      name: "Domain phone",
      platform: "ios",
    });

    const phoneClient = phone(paired.deviceToken);
    const device = phoneClient.domains;
    const expected = await reads(viaGateway(phoneClient.api));
    expect(expected.filter((result) => "value" in result)).toHaveLength(ui.DOMAIN_SERVICES.length - 1);
    paths.length = 0;
    expect(await reads(device)).toEqual(expected);
    // One capabilities read, then the phone reached each domain service itself, never a GatewayService twin.
    const probe = `/${ui.GatewayService.typeName}/${ui.GatewayService.method.getClientCapabilities.name}`;
    expect(paths.filter((path) => path === probe)).toHaveLength(1);
    expect(new Set(paths.flatMap((path) => (path === probe ? [] : [path.split("/")[1]])))).toEqual(
      new Set(ui.DOMAIN_SERVICES.map((service) => service.typeName)),
    );

    expect(await reads(phone().domains)).toEqual(refusedAll(Code.Unauthenticated));
    // The private BFF token is never valid on this listener.
    expect(await reads(phone(SERVICE_TOKEN).domains)).toEqual(refusedAll(Code.Unauthenticated));

    // Local-service-only methods refuse a device before their handler, with the policy's own reason.
    expect(await settleStream(device.diagnostics.watchDiagnosticsLogSource(LOG_SOURCE))).toEqual({
      code: Code.PermissionDenied,
      message: "Log sources require the private local service channel",
    });
    expect(await settle(device.threads.openThreadFile({ threadId: randomUUID(), path: "a.txt" }))).toEqual({
      code: Code.PermissionDenied,
      message: "Open files from the Canopy app on this computer.",
    });

    const { devices } = await gw.api.getMobileDevices({});
    await gw.api.revokeMobileDevice({ id: devices.find((entry) => entry.name === "Domain phone")!.id });
    expect(await reads(device)).toEqual(refusedAll(Code.Unauthenticated));
  }, 30_000);
});

describe("domain UI clients choose a path from the gateway's capabilities", () => {
  const servers: RunningGrpcServer[] = [];
  const reached: string[] = [];
  let handled = 0;

  /** Records the path of each call below the fallback. */
  const recording = (transport: Transport): Transport => ({
    unary: (method, ...rest) => (
      reached.push(`${method.parent.typeName}/${method.name}`),
      transport.unary(method, ...rest)
    ),
    stream: (method, ...rest) => (
      reached.push(`${method.parent.typeName}/${method.name}`),
      transport.stream(method, ...rest)
    ),
  });

  const gateway = (name: string) => `${ui.GatewayService.typeName}/${name}`;

  async function serve(routes: (router: ConnectRouter) => void) {
    const server = await startGrpcServer({ routes });
    servers.push(server);
    reached.length = 0;

    return uiDomainClients(uiServiceFallback(recording(createGrpcTransport({ baseUrl: server.url }))));
  }

  const older = (router: ConnectRouter, capabilities: boolean) =>
    router.service(ui.GatewayService, {
      ...(capabilities && { getClientCapabilities: () => ({ gatewayVersion: "0.12.0" }) }),
      getComputers: () => ({ listenerEnabled: true }),
      async *watchBotConversation(request) {
        yield { statusLine: request.botId };
      },
    });

  afterAll(async () => {
    await Promise.all(servers.map((server) => server.close()));
  });

  test("an older gateway gets every domain call as its GatewayService twin, once", async () => {
    for (const capabilities of [true, false]) {
      const domains = await serve((router) => older(router, capabilities));

      expect((await domains.computers.getComputers({})).listenerEnabled).toBe(true);
      expect((await domains.computers.getComputers({})).listenerEnabled).toBe(true);
      const statuses: string[] = [];

      for await (const conversation of domains.bots.watchBotConversation({ botId: "bot-1" }))
        statuses.push(conversation.statusLine);
      expect(statuses).toEqual(["bot-1"]);
      expect(reached).toEqual([
        gateway("GetClientCapabilities"),
        gateway("GetComputers"),
        gateway("GetComputers"),
        gateway("WatchBotConversation"),
      ]);
    }
  }, 15_000);

  test("a handler's own Unimplemented is never sent again as a GatewayService call", async () => {
    handled = 0;

    const domains = await serve((router) => {
      router.service(ui.GatewayService, {
        getClientCapabilities: () => ({ domainUiServices: [ui.ComputerService.typeName] }),
        getComputers: () => ({ listenerEnabled: true }),
      });
      router.service(ui.ComputerService, {
        getComputers: () => {
          handled++;
          throw new ConnectError("Not here", Code.Unimplemented);
        },
      });
    });

    const computers = `${ui.ComputerService.typeName}/GetComputers`;
    expect(await codeOf(domains.computers.getComputers({}))).toBe(Code.Unimplemented);
    expect(await codeOf(domains.computers.getComputers({}))).toBe(Code.Unimplemented);
    expect(handled).toBe(2);
    // Each Unimplemented answer makes the next call read the capabilities again; nothing is replayed.
    expect(reached).toEqual([gateway("GetClientCapabilities"), computers, gateway("GetClientCapabilities"), computers]);
  }, 15_000);
});
