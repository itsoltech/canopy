import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDirs } from "@canopy/testing";
import { startGrpcServer, type RunningGrpcServer } from "@canopy/transport";
import {
  Code,
  ConnectError,
  createClient,
  createHandlerContext,
  type Client,
  type HandlerContext,
} from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { actorContext, localServiceActor, requireActor, type ActorContext } from "../src/api/actor.ts";
import { withLocalServicePolicy } from "../src/api/actor-policy.ts";
import { deviceTokenAuth, serviceTokenAuth } from "../src/api/auth.ts";
import { GATEWAY_RPC_POLICY } from "../src/api/gateway-rpc-policy.ts";
import type { UiHandlers } from "../src/api/ui-service.ts";
import { MobileDevices } from "../src/core/mobile-devices.ts";
import { openRelocationDatabase } from "../src/migration/sqlite-relocation.ts";
import { gatewayRuntime } from "../src/runtime.ts";

type Api = Client<typeof ui.GatewayService>;

const SERVICE_TOKEN = randomBytes(32).toString("base64url");
const temp = tempDirs();

async function drain(messages: AsyncIterable<object>) {
  for await (const _ of messages) {
    /* drain */
  }
}

/** Settle the call first, then compare its code: undefined when it succeeded. */
const outcome = (call: Promise<object | void>) =>
  call.then(
    () => undefined,
    (error: Error) => ConnectError.from(error).code,
  );

/** Every `localServiceOnly` RPC, called with an empty request. */
const LOCAL_SERVICE_ONLY = {
  watchDiagnosticsLogSource: (api: Api) => drain(api.watchDiagnosticsLogSource({})),
  replyDiagnosticsLogSource: (api: Api) => api.replyDiagnosticsLogSource({}),
  watchAppControl: (api: Api) => drain(api.watchAppControl({})),
  reportAppControl: (api: Api) => api.reportAppControl({}),
  openThreadFile: (api: Api) => api.openThreadFile({}),
  revealThreadFile: (api: Api) => api.revealThreadFile({}),
};

/** GatewayService stubs behind the real policy: getOverview reports the caller, local methods count arrivals. */
function gatewayService() {
  const actors: ActorContext[] = [];
  const reached: string[] = [];

  const arrive = (name: string) => () => {
    reached.push(name);

    return {};
  };

  const handlers = withLocalServicePolicy<Partial<UiHandlers>>({
    getOverview: (_request, context) => {
      actors.push(requireActor(context));

      return create(ui.GetOverviewResponseSchema);
    },
    watchDiagnosticsLogSource: async function* () {
      reached.push("watchDiagnosticsLogSource");
      yield* [];
    },
    replyDiagnosticsLogSource: arrive("replyDiagnosticsLogSource"),
    watchAppControl: async function* () {
      reached.push("watchAppControl");
      yield* [];
    },
    reportAppControl: arrive("reportAppControl"),
    openThreadFile: arrive("openThreadFile"),
    revealThreadFile: arrive("revealThreadFile"),
  });

  return { actors, reached, handlers };
}

describe("per-request ActorContext on the process and Network access listeners", () => {
  const owner = randomUUID();
  const service = gatewayService();
  const servers: RunningGrpcServer[] = [];
  let runtime: ReturnType<typeof gatewayRuntime>;
  let devices: MobileDevices;
  let processUrl: string;
  let networkUrl: string;
  let anonymousUrl: string;

  const api = (url: string, token?: string): Api =>
    createClient(
      ui.GatewayService,
      createGrpcTransport({
        baseUrl: url,
        interceptors: [(next) => (r) => (token && r.header.set("authorization", `Bearer ${token}`), next(r))],
      }),
    );

  async function pair(kind: "mobile" | "desktop") {
    const invitation = await devices.create(kind);

    const paired = await devices.exchange(
      create(ui.ExchangeMobilePairingRequestSchema, {
        code: invitation.code,
        name: kind,
        platform: kind === "mobile" ? "ios" : "linux",
      }),
      kind,
    );

    return { token: paired.deviceToken, deviceId: paired.device!.id };
  }

  beforeAll(async () => {
    const path = join(temp("canopy-actor-context-"), "gateway.sqlite");
    await bootstrapSqlite({ sqlitePath: path });
    using db = openRelocationDatabase(path);
    db.query("INSERT INTO users (id,email,display_name,role) VALUES(?,?,'Fixture','admin')").run(owner, "o@localhost");
    runtime = gatewayRuntime({ CANOPY_SQLITE_PATH: path, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") });

    devices = new MobileDevices({
      runtime,
      userId: owner,
      publish: () => {},
      networkStatus: () =>
        create(ui.NetworkAccessSchema, {
          addresses: [{ origin: "https://127.0.0.1:1" }],
          fingerprint: "a".repeat(64),
        }),
    });

    const serve = async (interceptors: Parameters<typeof startGrpcServer>[0]["interceptors"]) => {
      const server = await startGrpcServer({
        routes: (router) => router.service(ui.GatewayService, service.handlers),
        ...(interceptors && { interceptors }),
      });

      servers.push(server);

      return server.url;
    };

    processUrl = await serve([serviceTokenAuth(SERVICE_TOKEN, owner)]);
    networkUrl = await serve([deviceTokenAuth(devices)]);
    // A listener that authenticates nothing: handlers must fail closed on their own.
    anonymousUrl = await serve(undefined);
  });

  afterAll(async () => {
    await Promise.all(servers.map((server) => server.close()));
    devices?.close();
    await runtime?.dispose();
  });

  test("the policy table and this test cover the same local-service-only RPCs", () => {
    const declared = Object.entries(GATEWAY_RPC_POLICY).flatMap(([name, policy]) =>
      policy.auth === "localServiceOnly" ? [name] : [],
    );

    expect(Object.keys(LOCAL_SERVICE_ONLY).sort()).toEqual(declared.sort());
  });

  test("the BFF token on the process listener acts as the owner's local service", async () => {
    const before = service.actors.length;
    await api(processUrl, SERVICE_TOKEN).getOverview({});
    const actor = service.actors.at(before);
    expect(actor).toEqual({ authKind: "localService", role: "owner", userId: owner });
    expect(Object.isFrozen(actor)).toBe(true);

    for (const [name, call] of Object.entries(LOCAL_SERVICE_ONLY)) {
      await call(api(processUrl, SERVICE_TOKEN));
      expect(service.reached.at(-1)).toBe(name);
    }

    await expect(api(processUrl, "not-the-service-token").getOverview({})).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
  });

  test("the BFF token on Network access authenticates nothing", async () => {
    const reached = service.reached.length;
    const network = api(networkUrl, SERVICE_TOKEN);
    await expect(network.getOverview({})).rejects.toMatchObject({ code: Code.Unauthenticated });

    for (const call of Object.values(LOCAL_SERVICE_ONLY))
      expect(await outcome(call(network))).toBe(Code.Unauthenticated);
    expect(service.reached).toHaveLength(reached);
  });

  test("paired devices act as the owner with their device and client kind, never as the local service", async () => {
    for (const kind of ["mobile", "desktop"] as const) {
      const { token, deviceId } = await pair(kind);
      const device = api(networkUrl, token);
      const before = service.actors.length;
      await device.getOverview({});
      expect(service.actors.at(before)).toEqual({
        authKind: "device",
        role: "owner",
        userId: owner,
        deviceId,
        clientKind: kind,
      });
      const reached = service.reached.length;

      for (const call of Object.values(LOCAL_SERVICE_ONLY))
        expect(await outcome(call(device))).toBe(Code.PermissionDenied);
      expect(service.reached).toHaveLength(reached);

      await devices.revoke(deviceId, "device");
      // A new connection, as the client opens after revocation cuts its streams.
      await expect(api(networkUrl, token).getOverview({})).rejects.toMatchObject({ code: Code.Unauthenticated });
    }
  });

  test("an admitted device with a client kind outside the schema is refused and its stream released", async () => {
    let releases = 0;
    let handled = 0;

    const admit: MobileDevices["admit"] = async () => ({
      identity: { deviceId: randomUUID(), userId: owner, clientKind: "tablet" },
      release: () => void releases++,
    });

    const server = await startGrpcServer({
      routes: (router) =>
        router.service(ui.GatewayService, {
          getOverview: () => {
            handled++;

            return create(ui.GetOverviewResponseSchema);
          },
        }),
      interceptors: [deviceTokenAuth({ admit })],
    });

    servers.push(server);
    expect(await outcome(api(server.url, "any-token").getOverview({}))).toBe(Code.Unauthenticated);
    expect({ releases, handled }).toEqual({ releases: 1, handled: 0 });
  });

  test("a request without an actor is refused before any handler work", async () => {
    const reached = service.reached.length;
    const anonymous = api(anonymousUrl, SERVICE_TOKEN);
    await expect(anonymous.getOverview({})).rejects.toMatchObject({ code: Code.Unauthenticated });

    for (const call of Object.values(LOCAL_SERVICE_ONLY))
      expect(await outcome(call(anonymous))).toBe(Code.PermissionDenied);
    expect(service.reached).toHaveLength(reached);
  });

  test("linked and internal calls never carry the local service, even with an actor on their context", async () => {
    const linked: HandlerContext = createHandlerContext({
      method: ui.GatewayService.method.openThreadFile,
      service: ui.GatewayService,
      protocolName: "canopy.link",
      requestMethod: "POST",
      url: "",
    });

    linked.values.set(actorContext, localServiceActor(owner));
    expect(() => requireActor(linked)).toThrow(expect.objectContaining({ code: Code.Unauthenticated }));
    const reached = service.reached.length;

    expect(() => service.handlers.openThreadFile!(create(ui.ThreadFileRequestSchema), linked)).toThrow(
      expect.objectContaining({ code: Code.PermissionDenied }),
    );
    expect(service.reached).toHaveLength(reached);
  });
});
