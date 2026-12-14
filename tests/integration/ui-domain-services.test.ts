import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Code, ConnectError, type Client, type ConnectRouter, type Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { createConnectTransport } from "@connectrpc/connect-web";
import { Provider, ui } from "@canopy/contracts";
import { startGrpcServer, type RunningGrpcServer } from "@canopy/transport";
import { uiDomainClients, uiServiceFallback, type UiDomainClients } from "@canopy/client-state/ui-services";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { rpcSnapshot } from "../../apps/gateway/src/diagnostics/snapshot.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { routedMobileClient } from "../../apps/mobile/src/api/routes.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, SERVICE_TOKEN, type ScriptedTestGateway } from "./support/gateway.ts";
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

const refusedAll = (code: Code, message?: string) =>
  Array(ui.DOMAIN_SERVICES.length).fill(expect.objectContaining({ code, ...(message && { message }) }));

const DEVICE_REFUSAL = "Invalid or revoked device token";

const domainServices = () => new Set(ui.DOMAIN_SERVICES.map((service) => service.typeName));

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

  /** The phone's domain clients without the fallback: every call takes its own domain path, as recorded in `paths`. */
  function directPhone(token?: string) {
    const { addresses, fingerprint } = gw.core.mobile.networkRoutes();

    return uiDomainClients(
      createConnectTransport({
        baseUrl: addresses[0]!,
        useBinaryFormat: true,
        // SAFETY: Connect invokes only the Fetch call signature, never Bun's static fetch.preconnect.
        fetch: ((input, init) => {
          paths.push(new URL(String(input)).pathname);

          return pinned.fetch(String(input), init, fingerprint);
        }) as typeof globalThis.fetch,
        interceptors: [
          (next) => (request) => {
            if (token) request.header.set("authorization", `Bearer ${token}`);

            return next(request);
          },
        ],
      }),
    );
  }

  /** Every domain read on Network access with `token` is refused as a device credential, on its own domain path. */
  async function refusedOnDomainPaths(token?: string) {
    paths.length = 0;
    expect(await reads(directPhone(token))).toEqual(refusedAll(Code.Unauthenticated, DEVICE_REFUSAL));
    expect(new Set(paths.map((path) => path.split("/")[1]))).toEqual(domainServices());
  }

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

    // The domain service and old gateway path use the same owner generation.
    const empty = await domains.github.listProjectPullRequests({});
    expect(empty.items).toEqual([]);
    expect(empty.snapshot).toBeTruthy();
    expect(await gw.api.listProjectPullRequests({ cursor: empty.snapshot })).toEqual(empty);
    const issuePage = await domains.connectors.listIssues({});
    expect(issuePage.items).toEqual([]);
    expect(issuePage.snapshot).toBeTruthy();
    expect(await gw.api.listIssues({ cursor: issuePage.snapshot })).toEqual(issuePage);
    const foreign = { projectId: randomUUID() };
    expect(await codeOf(domains.connectors.listIssues(foreign))).toBe(Code.NotFound);
    expect(await codeOf(gw.api.listIssues(foreign))).toBe(Code.NotFound);
    expect(await codeOf(domains.github.listProjectPullRequests(foreign))).toBe(Code.NotFound);
    expect(await codeOf(gw.api.listProjectPullRequests(foreign))).toBe(Code.NotFound);

    const missing = {
      repositoryName: "canopy/project",
      number: 1,
      sourceId: randomUUID(),
      repositoryKey: "canopy/project",
    };

    expect(await codeOf(domains.github.resolveProjectPullRequest(missing))).toBe(Code.NotFound);
    expect(await codeOf(gw.api.resolveProjectPullRequest(missing))).toBe(Code.NotFound);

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

  test("BotService scopes room history, posting, control and finish policy to the authenticated owner", async () => {
    const otherOwner = randomUUID();
    const privateBot = randomUUID();
    const projectId = randomUUID();
    const member = randomUUID();
    const otherProject = randomUUID();
    const otherRoom = randomUUID();
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO users (id,email,display_name,role)
              VALUES (${otherOwner},'room-owner@example.test','Other owner','user')`;
            yield* sql`INSERT INTO projects (id,owner_user_id,name,slug) VALUES
              (${projectId},${gw.userId},'My project','mine'),(${otherProject},${otherOwner},'Other project','other')`;
            yield* sql`INSERT INTO bots (id,owner_user_id,client_request_id,configuration,provider,provider_instance)
              VALUES (${privateBot},${otherOwner},'private-bot','{"name":"Private"}','codex','codex'),
                (${member},${gw.userId},'room-member','{"name":"Member"}','codex','codex')`;
            yield* sql`INSERT INTO bot_rooms (id,owner_user_id,name) VALUES
              (${otherRoom},${otherOwner},'Private room')`;
          }),
        ),
      ),
    );
    const api = processDomains(gw.grpcUrl, SERVICE_TOKEN).bots;

    const mine = await api.createBotRoom({
      name: "Mine",
      memberBotIds: [member],
      clientRequestId: randomUUID(),
    });

    const roomId = mine.room!.id;
    const project = { target: { case: "projectId", value: projectId } } as const;
    const scope = { target: { case: "roomId", value: roomId } } as const;
    const foreignScope = { target: { case: "roomId", value: otherRoom } } as const;

    expect((await api.listBotRooms({ projectId })).rooms).toEqual([]);
    expect(await api.updateBotFinishPolicy({ scope: project, mode: "findings" })).toMatchObject({
      effectiveMode: "findings",
    });
    expect(await api.getBotFinishPolicy({ scope })).toMatchObject({ mode: "off", effectiveMode: "off" });
    expect(await api.updateBotFinishPolicy({ scope, mode: "correct" })).toMatchObject({ effectiveMode: "correct" });

    const post = { roomId, expectedEpoch: 1, mode: "note", text: "Owner note", clientRequestId: randomUUID() };
    await api.postBotRoomMessage(post);
    const replay = await gw.api.postBotRoomMessage(post);
    expect(replay.entries.map((entry) => entry.text)).toEqual(["Owner note"]);
    expect(replay.assignments).toHaveLength(0);

    const secondProject = (await gw.api.createProject({ name: "Another room project" })).project!.id;

    const second = await api.createBotRoom({
      projectId: secondProject,
      name: "Another room",
      memberBotIds: [member],
      clientRequestId: randomUUID(),
    });

    const sidebar = await api.listBotRooms({});
    expect(sidebar.allProjects).toBe(true);
    expect(sidebar.rooms.map((r) => r.id)).toEqual([second.room!.id, roomId]);
    expect(sidebar.rooms[1]).toMatchObject({
      members: [{ botId: member, name: "Member" }],
      lastMessage: { text: "Owner note", authorBotId: "", createdAt: replay.entries[0]!.createdAt },
    });
    await gw.api.archiveProject({ projectId: secondProject });
    expect((await api.listBotRooms({})).rooms.map((r) => r.id)).toEqual([second.room!.id, roomId]);

    const unauthorizedMembers = { name: "Restricted", memberBotIds: [privateBot] };

    expect(await codeOf(api.createBotRoom({ ...unauthorizedMembers, projectId, clientRequestId: randomUUID() }))).toBe(
      Code.InvalidArgument,
    );
    expect(await codeOf(api.updateBotRoom({ ...unauthorizedMembers, roomId, expectedEpoch: 1 }))).toBe(
      Code.InvalidArgument,
    );
    expect((await api.getBotRoom({ roomId })).room).toMatchObject({
      projectId: "",
      name: "Mine",
      epoch: 1,
      members: [{ botId: member }],
    });
    expect(await codeOf(api.getBotRoom({ roomId: otherRoom }))).toBe(Code.NotFound);
    expect(await codeOf(api.getBotRoomActivity({ roomId: otherRoom }))).toBe(Code.NotFound);
    expect(await api.getBotRoomActivity({ roomId })).toMatchObject({ epoch: 1, lastSequence: 1n, running: {} });
    expect(await codeOf(api.postBotRoomMessage({ ...post, roomId: otherRoom, clientRequestId: randomUUID() }))).toBe(
      Code.NotFound,
    );
    expect(
      await codeOf(
        api.controlBotRoom({ roomId: otherRoom, expectedEpoch: 1, action: "reset", clientRequestId: randomUUID() }),
      ),
    ).toBe(Code.NotFound);

    for (const target of [
      { case: "roomId", value: otherRoom },
      { case: "botId", value: privateBot },
      { case: "projectId", value: otherProject },
    ] as const) {
      expect(await codeOf(api.getBotFinishPolicy({ scope: { target } }))).toBe(Code.NotFound);
    }

    expect(await codeOf(api.updateBotFinishPolicy({ scope: foreignScope, mode: "continue" }))).toBe(Code.NotFound);
    expect(await codeOf(api.listBotFinishFindings({ scope: foreignScope }))).toBe(Code.NotFound);
    expect(await codeOf(processDomains(gw.grpcUrl).bots.getBotRoom({ roomId }))).toBe(Code.Unauthenticated);

    await api.controlBotRoom({ action: "reset", roomId, expectedEpoch: 1, clientRequestId: randomUUID() });
    expect((await api.listBotRooms({})).rooms.find((r) => r.id === roomId)!.lastMessage).toBeUndefined();
    await api.controlBotRoom({ action: "archive", roomId, expectedEpoch: 2, clientRequestId: randomUUID() });
    expect((await api.listBotRooms({})).rooms.map((r) => r.id)).toEqual([second.room!.id]);
  });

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

  test("a paired phone can manage and run automations until its device is revoked", async () => {
    const pair = async (platform: "ios" | "android") => {
      const { code } = await gw.api.createMobilePairing({});
      const paired = await phone().pairing.exchangeMobilePairing({ code, name: "Automation phone", platform });

      return { id: paired.device!.id, api: phone(paired.deviceToken).api };
    };

    const { api, id: deviceId } = await pair("ios");
    const { methods } = await api.getClientCapabilities({});
    expect(methods).toEqual(
      expect.arrayContaining([
        "ListAutomations",
        "SaveAutomation",
        "RunAutomation",
        "DeleteAutomation",
        "ListAutomationScenarios",
        "SaveAutomationScenarios",
        "ListAutomationSamples",
      ]),
    );
    const project = (await gw.api.getOverview({})).projects.find((p) => p.kind === "scratch")!;
    const workspaceId = project.workspaces.find((w) => w.workerId === gw.workerId)!.id;

    const { thread } = await gw.api.createThread({
      projectId: project.id,
      workspaceId,
      provider: Provider.CODEX,
      title: "Before",
    });

    const threadId = thread!.id;

    const ready = await eventually(
      () => gw.api.getThread({ threadId }),
      (r) => r.thread?.status === "idle",
    );

    expect(ready.thread?.status).toBe("idle");

    const input = {
      name: "Rename from phone",
      enabled: true,
      graphJson: JSON.stringify({
        version: 1,
        nodes: [
          { id: "start", x: 0, y: 0, step: { kind: "manual" } },
          { id: "rename", x: 0, y: 150, step: { kind: "rename", threadId, title: "After" } },
        ],
        links: [{ from: "start", port: "next", to: "rename" }],
      }),
    };

    const { id, revision } = await api.saveAutomation(input);
    const target = { id, revision };
    const workflow = { automationId: id };

    const scenario = {
      name: "Before launch",
      eventJson: '{"event":"manual"}',
      expectedPath: "start.manual.next/rename.rename.next",
    };

    const write = { ...workflow, revision: 0, scenarios: [scenario] };
    await expect(
      api.saveAutomationScenarios({
        ...write,
        scenarios: [{ ...scenario, eventJson: '{"event":"manual","sourceKey":"private"}' }],
      }),
    ).rejects.toThrow("Use only workflow event fields");
    const stored = await api.saveAutomationScenarios(write);
    expect(stored.revision).toBe(1);
    expect(stored.scenarios).toMatchObject([scenario]);
    const samples = { triggerJson: JSON.stringify({ kind: "thread", event: "completed", projectId: project.id }) };
    const examples = await api.listAutomationSamples(samples);
    expect(examples.eventsJson.some((json) => json.includes(threadId) && json.includes("Before"))).toBe(true);
    expect((await gw.api.getThread({ threadId })).thread?.title).toBe("Before");
    expect((await api.listAutomations({})).automations.find((item) => item.id === id)).toMatchObject({
      revision,
      runs: [],
    });
    const run = await api.runAutomation(target);
    expect(run.runs).toMatchObject([{ status: "Completed", event: "manual", threadIds: [threadId] }]);
    expect((await gw.api.getThread({ threadId })).thread?.title).toBe("After");
    expect((await api.listAutomations({})).automations).toEqual([run]);

    await gw.api.revokeMobileDevice({ id: deviceId });
    expect(await codeOf(api.listAutomations({}))).toBe(Code.Unauthenticated);
    expect(await codeOf(api.saveAutomation({ ...input, ...target, name: "Changed" }))).toBe(Code.Unauthenticated);
    expect(await codeOf(api.listAutomationScenarios(workflow))).toBe(Code.Unauthenticated);
    expect(await codeOf(api.saveAutomationScenarios({ ...write, revision: 1 }))).toBe(Code.Unauthenticated);
    expect(await codeOf(api.listAutomationSamples(samples))).toBe(Code.Unauthenticated);
    expect(await codeOf(api.runAutomation(target))).toBe(Code.Unauthenticated);
    expect(await codeOf(api.deleteAutomation(target))).toBe(Code.Unauthenticated);

    const other = await pair("android");
    expect((await other.api.listAutomations({})).automations).toEqual([run]);
    expect(await other.api.listAutomationScenarios(workflow)).toEqual(stored);
    await expect(other.api.saveAutomationScenarios({ ...write, scenarios: [] })).rejects.toThrow(
      "test scenarios changed",
    );
    const cleared = await other.api.saveAutomationScenarios({ ...workflow, revision: stored.revision, scenarios: [] });
    expect(cleared).toMatchObject({ revision: 2, scenarios: [] });
    await other.api.deleteAutomation(target);
    expect(await codeOf(other.api.listAutomationScenarios(workflow))).toBe(Code.NotFound);
    expect((await gw.api.listAutomations({})).automations).toEqual([]);
    await other.api.unpairMobileDevice({});
  }, 15_000);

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
    expect(new Set(paths.flatMap((path) => (path === probe ? [] : [path.split("/")[1]])))).toEqual(domainServices());

    await refusedOnDomainPaths();
    // The private BFF token is never valid on this listener.
    await refusedOnDomainPaths(SERVICE_TOKEN);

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
    await refusedOnDomainPaths(paired.deviceToken);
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

  test("a call that runs out of time or is canceled while capabilities load is never sent", async () => {
    handled = 0;
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));

    const domains = await serve((router) => {
      router.service(ui.GatewayService, {
        getClientCapabilities: async () => (await opened, { domainUiServices: [ui.BotService.typeName] }),
      });
      router.service(ui.BotService, {
        createBot: () => (handled++, {}),
      });
    });

    const bot = { configuration: { name: "Late" } };
    expect(await codeOf(domains.bots.createBot(bot, { timeoutMs: 50 }))).toBe(Code.DeadlineExceeded);
    const canceled = new AbortController();
    const call = codeOf(domains.bots.createBot(bot, { signal: canceled.signal }));
    canceled.abort();
    expect(await call).toBe(Code.Canceled);

    // The shared read kept going for the next caller; the expired and canceled calls never reached the gateway.
    open();
    await domains.bots.createBot(bot, { timeoutMs: 5000 });
    expect(handled).toBe(1);
    expect(reached).toEqual([gateway("GetClientCapabilities"), `${ui.BotService.typeName}/CreateBot`]);
  }, 15_000);

  test("Unimplemented in the middle of a domain stream reaches the caller once and refreshes capabilities", async () => {
    handled = 0;

    const domains = await serve((router) => {
      router.service(ui.GatewayService, {
        getClientCapabilities: () => ({ domainUiServices: [ui.BotService.typeName] }),
      });
      router.service(ui.BotService, {
        async *watchBotConversation(request) {
          handled++;
          yield { statusLine: request.botId };
          throw new ConnectError("Not here", Code.Unimplemented);
        },
      });
    });

    const watch = `${ui.BotService.typeName}/WatchBotConversation`;

    for (let round = 0; round < 2; round++) {
      const statuses: string[] = [];

      const failed = await (async () => {
        for await (const conversation of domains.bots.watchBotConversation({ botId: "bot-1" }))
          statuses.push(conversation.statusLine);
      })().then(
        () => undefined,
        (cause: unknown) => ConnectError.from(cause),
      );

      expect(statuses).toEqual(["bot-1"]);
      expect(failed).toMatchObject({ code: Code.Unimplemented, rawMessage: "Not here" });
    }

    expect(handled).toBe(2);
    expect(reached).toEqual([gateway("GetClientCapabilities"), watch, gateway("GetClientCapabilities"), watch]);
  }, 15_000);
});
