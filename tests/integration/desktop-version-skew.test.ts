import { describe, expect, test } from "bun:test";
import type { Http2Session } from "node:http2";
import { create, toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { setBffTarget } from "@canopy/domain/bff-target";
import { Code, ConnectError, createClient, type ServiceImpl } from "@connectrpc/connect";
import { createAsyncIterable } from "@connectrpc/connect/protocol";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { startGrpcServer, routedPinnedTransport } from "@canopy/transport";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { openListener } from "../../apps/gateway/src/network/listener.ts";
import { desktopGateway, type GatewayCompatibility } from "../../apps/web/src/lib/server/desktop-gateway.ts";
import { failure } from "./support/gateway.ts";

const codeOf = (call: Promise<unknown>) =>
  call.then(
    () => undefined,
    (cause: unknown) => ConnectError.from(cause).code,
  );

async function remoteDesktop(handlers: Partial<ServiceImpl<typeof ui.GatewayService>>, now = Date.now) {
  const identity = await generateIdentity();

  const server = await startGrpcServer({
    tls: { cert: identity.certificate, key: identity.privateKey },
    routes: (router) => router.service(ui.GatewayService, handlers),
  });

  const routes = JSON.stringify({ fingerprint: identity.fingerprint, addresses: [server.url] });
  const bff = desktopGateway(routes, "test-desktop-token", now);

  return { bff, api: createClient(ui.GatewayService, bff.transport), [Symbol.asyncDispose]: () => server.close(0) };
}

describe("bundled desktop BFF protocol negotiation over real TLS", () => {
  const methods = ui.GatewayService.methods.map((m) => m.name);

  for (const scenario of [
    {
      label: "same protocol, different build",
      minProtocol: 1,
      maxProtocol: 1,
      gatewayVersion: "0.0.1",
      state: "ready",
    },
    { label: "new build, same protocol", minProtocol: 1, maxProtocol: 1, gatewayVersion: "99.0.0", state: "ready" },
    {
      label: "gateway needs a newer client",
      minProtocol: 2,
      maxProtocol: 2,
      gatewayVersion: "99.0.0",
      state: "app-update",
    },
    {
      label: "gateway lacks protocol negotiation",
      minProtocol: 0,
      maxProtocol: 0,
      gatewayVersion: "0.0.1",
      state: "gateway-update",
    },
  ] satisfies {
    label: string;
    minProtocol: number;
    maxProtocol: number;
    gatewayVersion: string;
    state: GatewayCompatibility["state"];
  }[]) {
    test(scenario.label, async () => {
      const identity = await generateIdentity();
      let calls = 0;

      const server = await startGrpcServer({
        tls: { cert: identity.certificate, key: identity.privateKey },
        routes: (router) =>
          router.service(ui.GatewayService, {
            getClientCapabilities: () =>
              create(ui.ClientCapabilitiesSchema, { ...scenario, methods, gatewayName: "Test gateway" }),
            getOverview: () => {
              calls++;

              return {};
            },
          }),
      });

      try {
        const bff = desktopGateway(
          toJsonString(
            ui.MobileRoutesSchema,
            create(ui.MobileRoutesSchema, { fingerprint: identity.fingerprint, addresses: [server.url] }),
          ),
          "test-desktop-token",
        );

        const status = await bff.compatibility();
        expect(status.state).toBe(scenario.state);
        expect(status.linkedComputers).toBe(false);

        if (scenario.state === "ready") {
          expect(status.message).toBe("");
          await createClient(ui.GatewayService, bff.transport).getOverview({});
          expect(calls).toBe(1);
        } else {
          expect(await failure(createClient(ui.GatewayService, bff.transport).getOverview({}))).toContain("Update");
          expect(calls).toBe(0);
        }
      } finally {
        await server.close(0);
      }
    });
  }

  test("missing handshake RPC gives an update state; missing optional RPC keeps core screens usable", async () => {
    const identity = await generateIdentity();

    for (const handshake of [false, true]) {
      const server = await startGrpcServer({
        tls: { cert: identity.certificate, key: identity.privateKey },
        routes: (router) =>
          router.service(ui.GatewayService, {
            ...(handshake && {
              getClientCapabilities: () => ({
                minProtocol: 1,
                maxProtocol: 1,
                methods: methods.filter((m) => m !== "ListBots"),
              }),
            }),
            getOverview: () => ({}),
            getSettings: () => ({}),
          }),
      });

      try {
        const bff = desktopGateway(
          JSON.stringify({ fingerprint: identity.fingerprint, addresses: [server.url] }),
          "test-desktop-token",
        );

        const client = createClient(ui.GatewayService, bff.transport);
        expect((await bff.compatibility()).state).toBe(handshake ? "ready" : "gateway-update");

        if (handshake) {
          await client.getOverview({});
          await client.getSettings({});
          expect(await failure(client.listBots({}))).toContain("Update Canopy on your gateway");
          // Descriptor says available, old gateway nevertheless has no implementation.
          expect(await failure(client.getWorkerSetup({}))).toContain("Update Canopy on your gateway");
        }
      } finally {
        await server.close(0);
      }
    }
  });

  const ready = { minProtocol: 1, maxProtocol: 1, methods };

  test("one timed-out handshake shares its retry across calls and a subscription, without replaying the mutation", async () => {
    const retry = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const mutations: string[] = [];
    let probes = 0;
    let streams = 0;

    await using desktop = await remoteDesktop({
      async getClientCapabilities(_request, context) {
        if (context.requestHeader.get("authorization") !== "Bearer test-desktop-token")
          throw new ConnectError("Missing credential", Code.Unauthenticated);

        probes++;

        if (probes === 1) throw new ConnectError("Busy", Code.DeadlineExceeded);

        retry.resolve();
        await release.promise;

        return ready;
      },
      async *watchOverview() {
        streams++;
        yield {};
      },
      createProject(request) {
        mutations.push(request.name);
        throw new ConnectError("Lost response", Code.DeadlineExceeded);
      },
      getOverview: () => ({}),
    });

    const { api } = desktop;
    const watch = api.watchOverview({}, { timeoutMs: 0 })[Symbol.asyncIterator]();
    const first = watch.next();
    const overview = api.getOverview({});

    try {
      await Promise.race([retry.promise, first, overview]);
      const abort = new AbortController();
      const canceled = api.createProject({ name: "Canceled" }, { signal: abort.signal });
      abort.abort();
      expect(await codeOf(canceled)).toBe(Code.Canceled);
      expect(await codeOf(api.createProject({ name: "Expired" }, { timeoutMs: 30 }))).toBe(Code.DeadlineExceeded);

      const mutation = api.createProject({ name: "Once" });
      release.resolve();
      expect(await codeOf(mutation)).toBe(Code.DeadlineExceeded);
      await overview;
      expect((await first).done).toBe(false);
      expect((await watch.next()).done).toBe(true);
      await api.getOverview({});
      expect(probes).toBe(2);
      expect(streams).toBe(1);
      expect(mutations).toEqual(["Once"]);
    } finally {
      release.resolve();
      await Promise.allSettled([overview, first, watch.return?.()]);
    }
  });

  test("a persistent timeout stops after one retry and recovers on demand after the cooldown", async () => {
    let now = 0;
    let probes = 0;
    let calls = 0;
    let offline = false;

    await using desktop = await remoteDesktop(
      {
        getClientCapabilities() {
          probes++;

          if (offline) throw new ConnectError("Busy", Code.DeadlineExceeded);

          return ready;
        },
        getOverview() {
          calls++;

          return {};
        },
      },
      () => now,
    );

    expect((await desktop.bff.compatibility()).state).toBe("ready");
    now += 60_000;
    offline = true;
    expect(await codeOf(desktop.api.getOverview({}))).toBe(Code.DeadlineExceeded);
    offline = false;
    now += 999;
    expect(await codeOf(desktop.api.getOverview({}))).toBe(Code.DeadlineExceeded);
    expect(probes).toBe(3);
    expect(calls).toBe(0);
    now++;
    await desktop.api.getOverview({});
    expect(calls).toBe(1);
    expect(probes).toBe(4);
  });

  test("a pre-sleep reply cannot authorize a call after revocation during sleep", async () => {
    let now = 0;
    let probes = 0;
    let calls = 0;

    await using desktop = await remoteDesktop(
      {
        getClientCapabilities() {
          probes++;

          if (probes > 1) throw new ConnectError("Revoked", Code.Unauthenticated);
          now += 120_000;

          return ready;
        },
        getOverview() {
          calls++;

          return {};
        },
      },
      () => now,
    );

    expect(await codeOf(desktop.api.getOverview({}))).toBe(Code.Unauthenticated);
    expect((await desktop.bff.compatibility()).state).toBe("pairing");
    expect(probes).toBe(2);
    expect(calls).toBe(0);
  });

  test("mid-stream restart invalidates the handshake and the new protocol gates the next call", async () => {
    let probes = 0;
    let calls = 0;

    await using desktop = await remoteDesktop({
      getClientCapabilities() {
        probes++;

        return probes === 1 ? ready : { minProtocol: 2, maxProtocol: 2, methods };
      },
      async *watchOverview() {
        yield {};
        throw new ConnectError("Restart", Code.Unavailable);
      },
      getOverview() {
        calls++;

        return {};
      },
    });

    const watch = desktop.api.watchOverview({})[Symbol.asyncIterator]();
    expect((await watch.next()).done).toBe(false);
    expect(await codeOf(watch.next())).toBe(Code.Unavailable);
    expect(await codeOf(desktop.api.getOverview({}))).toBe(Code.FailedPrecondition);
    expect(probes).toBe(2);
    expect(calls).toBe(0);
  });

  test("return and throw reach the gateway while the next subscription read is pending", async () => {
    await using desktop = await remoteDesktop({
      getClientCapabilities: () => ready,
      async *watchOverview(_request, context) {
        const stopped = Promise.withResolvers<void>();
        context.signal.addEventListener("abort", () => stopped.resolve(), { once: true });
        yield {};
        await stopped.promise;
      },
    });

    for (const action of ["return", "throw"]) {
      // A client generator would serialize next and return. Exercise the BFF transport directly.
      const safety = AbortSignal.timeout(1500);

      const response = await desktop.bff.transport.stream(
        ui.GatewayService.method.watchOverview,
        safety,
        0,
        undefined,
        createAsyncIterable([{}]),
      );

      const iterator = response.message[Symbol.asyncIterator]();
      expect((await iterator.next()).done).toBe(false);
      const pending = codeOf(iterator.next());

      try {
        if (action === "return") expect((await iterator.return?.())?.done).toBe(true);
        else {
          const reason = new ConnectError("Stop watching", Code.Aborted);

          if (!iterator.throw) throw new Error("Missing stream throw");
          expect(await codeOf(iterator.throw(reason))).toBe(Code.Aborted);
        }
      } finally {
        await pending;
      }

      expect(safety.aborted).toBe(false);
    }
  });

  test("switching targets while negotiating prevents a retry and dispatch to the previous gateway", async () => {
    const previous = globalThis.canopyBffTarget;
    let probes = 0;
    let calls = 0;

    await using desktop = await remoteDesktop({
      getClientCapabilities() {
        probes++;

        if (probes === 1) {
          setBffTarget({ mode: "offline" });
          throw new ConnectError("Busy", Code.DeadlineExceeded);
        }

        return ready;
      },
      createProject() {
        calls++;

        return {};
      },
    });

    try {
      expect(await codeOf(desktop.api.createProject({ name: "Old target" }))).toBe(Code.Aborted);
      expect(probes).toBe(1);
      expect(calls).toBe(0);
    } finally {
      globalThis.canopyBffTarget = previous;
    }
  });

  test("a route update during a shared TLS probe sends pending calls only to the new gateway address", async () => {
    const identity = await generateIdentity();
    const tls = { cert: identity.certificate, key: identity.privateKey };
    const calls: string[] = [];

    const listen = (name: string) =>
      startGrpcServer({
        tls,
        routes: (router) =>
          router.service(ui.GatewayService, {
            getOverview() {
              calls.push(name);

              return {};
            },
          }),
      });

    const old = await listen("old");
    const next = await listen("next");

    try {
      const { fingerprint } = identity;
      const routed = routedPinnedTransport({ fingerprint, addresses: ["https://127.0.0.1:1"] });
      const api = createClient(ui.GatewayService, routed.transport);
      routed.update({ fingerprint, addresses: [old.url] });
      const pending = api.getOverview({});
      routed.update({ fingerprint, addresses: [next.url] });
      await Promise.all([pending, api.getOverview({})]);
      expect(calls).toEqual(["next", "next"]);
      expect(routed.connection().lastAddress).toBe(next.url);
    } finally {
      await Promise.all([old.close(0), next.close(0)]);
    }
  });

  test("a withdrawn address drains its stream and gets a fresh session if announced again", async () => {
    const identity = await generateIdentity();
    const resume = Promise.withResolvers<void>();
    const drained = Promise.withResolvers<void>();
    const idleClosed = Promise.withResolvers<void>();
    const sessions = new Set<Http2Session>();

    const adapter = connectNodeAdapter({
      routes: (router) =>
        router.service(ui.GatewayService, {
          getOverview: () => ({}),
          async *watchOverview() {
            yield {};
            await resume.promise;
            yield {};
          },
        }),
    });

    const listener = await openListener({
      host: "127.0.0.1",
      port: 0,
      identity,
      route: () => (request, response) => {
        const session = request.stream.session;

        if (session && !sessions.has(session)) {
          sessions.add(session);
          session.once("close", sessions.size === 1 ? drained.resolve : idleClosed.resolve);
        }

        adapter(request, response);
      },
    });

    const fallback = { fingerprint: identity.fingerprint, addresses: ["https://127.0.0.1:1"] };
    const routes = { ...fallback, addresses: [`https://127.0.0.1:${listener.port}`] };
    const routed = routedPinnedTransport(fallback);
    const api = createClient(ui.GatewayService, routed.transport);
    routed.update(routes);
    const watch = api.watchOverview({})[Symbol.asyncIterator]();

    try {
      expect((await watch.next()).done).toBe(false);
      routed.update(fallback);
      routed.update(routes);
      await api.getOverview({});
      expect(sessions.size).toBe(2);
      resume.resolve();
      expect((await watch.next()).done).toBe(false);
      expect((await watch.next()).done).toBe(true);
      await drained.promise;
      await api.getOverview({});
      expect(sessions.size).toBe(2);
      routed.update(fallback);
      await idleClosed.promise;
    } finally {
      resume.resolve();
      await watch.return?.();
      await listener.close();
    }
  });

  test("a mutation whose response is lost is sent only once, even with another verified route", async () => {
    const identity = await generateIdentity();
    let requests = 0;

    const listener = await openListener({
      host: "127.0.0.1",
      port: 0,
      identity,
      route: () => (request) => {
        requests++;
        request.socket.destroy();
      },
    });

    try {
      const transport = routedPinnedTransport(
        {
          fingerprint: identity.fingerprint,
          addresses: [`https://127.0.0.1:${listener.port}`, `https://localhost:${listener.port}`],
        },
        "test-desktop-token",
      ).transport;

      expect(
        await failure(createClient(ui.GatewayService, transport).createProject({ name: "Once" }, { timeoutMs: 3000 })),
      ).not.toBe("");
      expect(requests).toBe(1);
    } finally {
      await listener.close();
    }
  });
});
