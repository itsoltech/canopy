import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { create, toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { openListener, type Listener } from "../../apps/gateway/src/network/listener.ts";
import { plannedDeparture } from "../../apps/mobile/src/api/departure.ts";
import {
  ProbeError,
  routedMobileClient,
  type MobileConnection,
  type PinnedTransport,
} from "../../apps/mobile/src/api/routes.ts";
import { nodePinnedTransport } from "./support/phone.ts";

/** A phone returning with dead routes in its pairing: a blackholed address (connects, never answers TLS, like a
 * LAN address seen from another network) and a refused one, before the computer's working address. */
describe("phone route selection", () => {
  let computer: Listener;
  const blackholes: Server[] = [];
  const held = new Set<Socket>();
  let fingerprint = "";
  let alive = "";
  let silent = "";
  let quiet = "";
  let refused = "";
  let requests = 0;
  let updates = create(ui.UpdatesSnapshotSchema);

  beforeAll(async () => {
    const identity = await generateIdentity();
    fingerprint = identity.fingerprint;

    const adapter = connectNodeAdapter({
      routes: (router) =>
        router.service(ui.GatewayService, {
          getUpdates: () => updates,
          getOverview: () => {
            requests++;

            return create(ui.GetOverviewResponseSchema, {});
          },
          async *watchOverview(_request, context) {
            if (updates.departure)
              yield create(ui.OverviewUpdateSchema, { change: { case: "gatewayDeparture", value: updates.departure } });

            while (!context.signal.aborted) {
              yield create(ui.OverviewUpdateSchema, {});
              await Bun.sleep(25);
            }
          },
        }),
    });

    computer = await openListener({ host: "127.0.0.1", port: 0, identity, route: () => adapter });
    alive = `https://127.0.0.1:${computer.port}`;
    [silent, quiet] = await Promise.all([hole(), hole()]);
    const spare = createServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    // SAFETY: the spare server listened on a TCP host/port; closed, its port refuses connections.
    refused = `https://127.0.0.1:${(spare.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => spare.close(() => resolve()));
  });

  afterAll(async () => {
    for (const socket of held) socket.destroy();
    await Promise.all(blackholes.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
    await computer?.close();
  });

  /** Accepts the connection and never answers the TLS handshake. */
  async function hole() {
    const server = createServer((socket) => held.add(socket));
    blackholes.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    // SAFETY: the blackhole listens on a TCP host/port.
    return `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  /** The real TLS transport, counting probes per address and resets. */
  function counted() {
    const real = nodePinnedTransport();
    const probes = new Map<string, number>();
    let resets = 0;

    const transport: PinnedTransport = {
      probe: (origin, pin, signal, timeoutMs) => {
        probes.set(origin, (probes.get(origin) ?? 0) + 1);

        return real.probe(origin, pin, signal, timeoutMs);
      },
      fetch: real.fetch,
      reset: () => resets++,
    };

    return { transport, probes, resets: () => resets };
  }

  function phone(transport: PinnedTransport, saved: (connection: MobileConnection) => void = () => {}) {
    // The pairing saved a dead route as the last one that worked.
    return routedMobileClient({
      connection: { fingerprint, addresses: [silent, refused, quiet, alive], lastAddress: silent },
      transport,
      changed: saved,
    });
  }

  test("dead routes cost a moment, not their timeouts, and the working one is saved", async () => {
    const { transport } = counted();
    let saved: MobileConnection | undefined;
    const client = phone(transport, (connection) => (saved = connection));
    const started = performance.now();
    await client.api.getOverview({});

    // Probing one route after another waited for every dead route's 2 s timeout first.
    expect(performance.now() - started).toBeLessThan(1500);
    expect(saved?.lastAddress).toBe(alive);
  });

  test("a persisted gateway departure keeps the last route until its window ends; peer departures do not pin it", async () => {
    const { transport, probes } = counted();

    const announcement = create(ui.GatewayDepartureSchema, {
      id: "attempt",
      state: "restarting",
      targetVersion: "1.1.0",
      startedAtMs: BigInt(Date.now()),
      windowMs: 300_000,
    });

    const client = routedMobileClient({
      connection: {
        fingerprint,
        addresses: [refused, alive],
        lastAddress: refused,
        departure: toJsonString(ui.GatewayDepartureSchema, announcement),
      },
      transport,
    });

    const before = requests;
    await expect(client.api.getOverview({})).rejects.toThrow();
    expect(probes.get(alive)).toBeUndefined();
    expect(requests).toBe(before);
    client.departure.receive(
      create(ui.GatewayDepartureSchema, { ...announcement, nodeId: "peer", state: "succeeded" }),
    );
    await expect(client.api.getOverview({})).rejects.toThrow();
    expect(requests).toBe(before);

    // A user can correct the address even before a planned restart window expires.
    const edited = routedMobileClient({ connection: client.connection(), transport });
    edited.setManualAddress(alive);
    await edited.api.getOverview({});
    expect(edited.diagnostics.snapshot().active).toBe(alive);

    // Expiry resumes the ordinary route race. An expired checkpoint also does not survive a phone restart.
    try {
      setSystemTime(new Date(Number(announcement.startedAtMs) + announcement.windowMs + 1));
      await client.api.getOverview({});
      expect(requests).toBe(before + 2);
      expect(client.connection().lastAddress).toBe(alive);
      const restored = routedMobileClient({ connection: client.connection(), transport });
      restored.departure.receive(announcement);
      expect(restored.departure.snapshot()).toBeUndefined();
    } finally {
      setSystemTime();
    }

    const next = create(ui.GatewayDepartureSchema, {
      ...announcement,
      id: "next-attempt",
      startedAtMs: BigInt(Date.now()),
    });

    client.departure.receive(next);
    client.departure.receive(create(ui.GatewayDepartureSchema, { ...next, state: "succeeded", version: "1.1.0" }));
    // In-flight reads of either attempt can arrive after the live success event.
    client.departure.receive(next);
    client.departure.receive(announcement);
    expect(client.departure.snapshot()?.state).toBe("succeeded");
    expect(client.departure.snapshot()?.id).toBe(next.id);
    await client.api.getOverview({});
    expect(requests).toBe(before + 3);
  });

  test("a running target version retires a pending restart even when later subscriptions replay it", async () => {
    const client = routedMobileClient({
      connection: { fingerprint, addresses: [alive], lastAddress: alive },
      transport: nodePinnedTransport(),
    });

    const started = Date.now();

    const announcement = create(ui.GatewayDepartureSchema, {
      id: "old-restart",
      state: "restarting",
      version: "1.0.0",
      targetVersion: "1.1.0",
      startedAtMs: BigInt(started),
      windowMs: 300_000,
    });

    const receiveReplay = async () => {
      const controller = new AbortController();

      try {
        for await (const { change } of client.api.watchOverview({}, { signal: controller.signal, timeoutMs: 2000 })) {
          if (change.case === "gatewayDeparture") {
            client.departure.receive(change.value);

            return;
          }
        }

        throw new Error("Overview ended before replaying the restart");
      } finally {
        controller.abort();
      }
    };

    try {
      setSystemTime(new Date(started));
      updates = create(ui.UpdatesSnapshotSchema, { gatewayVersion: announcement.version });
      const beforeRestart = await client.api.getUpdates({});
      updates.departure = announcement;
      await receiveReplay();
      client.departure.reconcile(beforeRestart, undefined);
      const pending = client.departure.snapshot();
      client.departure.reconcile(await client.api.getUpdates({}), pending);
      expect(client.departure.snapshot()?.state).toBe("restarting");

      updates.gatewayVersion = announcement.targetVersion;
      updates.gatewayState = "starting";
      client.departure.reconcile(await client.api.getUpdates({}), pending);
      expect(plannedDeparture(client.departure.snapshot())).toBe(true);

      updates.gatewayState = "succeeded";
      client.departure.reconcile(await client.api.getUpdates({}), pending);
      const returned = client.departure.snapshot();
      expect(returned).toMatchObject({ state: "succeeded", version: announcement.targetVersion });
      expect(client.departure.resultDeadline()).toBe(started + 15_000);

      setSystemTime(new Date(started + 16_000));
      await receiveReplay();
      client.departure.reconcile(await client.api.getUpdates({}), returned);
      expect(client.departure.snapshot()).toBe(returned);
      expect(client.departure.resultDeadline()).toBeLessThan(Date.now());

      updates.departure = undefined;
      const oldRead = await client.api.getUpdates({});

      const next = create(ui.GatewayDepartureSchema, {
        ...announcement,
        id: "new-restart",
        startedAtMs: BigInt(Date.now()),
        version: announcement.targetVersion,
        targetVersion: "",
      });

      client.departure.receive(next);
      client.departure.reconcile(oldRead, returned);
      expect(client.departure.snapshot()).toBe(next);

      client.departure.reconcile(await client.api.getUpdates({}), next);
      expect(client.departure.snapshot()?.state).toBe("succeeded");
    } finally {
      updates = create(ui.UpdatesSnapshotSchema);
      setSystemTime();
    }
  });

  test("a ready binary gateway retires a stale same-version restart without replaying it", async () => {
    const { departure, api } = routedMobileClient({
      connection: { fingerprint, addresses: [alive], lastAddress: alive },
      transport: nodePinnedTransport(),
    });

    const announcement = create(ui.GatewayDepartureSchema, {
      id: "handover",
      state: "restarting",
      version: "0.7.0-nightly.18",
      startedAtMs: BigInt(Date.now()),
      windowMs: 300_000,
    });

    try {
      updates = create(ui.UpdatesSnapshotSchema, {
        gatewayVersion: announcement.version,
        gatewayInstallKind: "binary",
        gatewayState: "succeeded",
        departure: announcement,
      });

      const olderRead = await api.getUpdates({});
      departure.receive(announcement);
      departure.reconcile(olderRead, undefined);
      expect(departure.snapshot()?.state).toBe("restarting");

      for (const gatewayState of ["restarting", "shutting_down", "starting"]) {
        updates.gatewayState = gatewayState;
        departure.reconcile(await api.getUpdates({}), announcement);
        expect(plannedDeparture(departure.snapshot())).toBe(true);
      }

      updates.gatewayState = "succeeded";
      updates.gatewayBundled = true;
      departure.reconcile(await api.getUpdates({}), announcement);
      expect(plannedDeparture(departure.snapshot())).toBe(true);

      updates.gatewayBundled = false;
      departure.reconcile(await api.getUpdates({}), announcement);
      expect(departure.snapshot()?.state).toBe("dismissed");
      expect(departure.resultDeadline()).toBe(0);
      departure.receive(announcement);
      expect(plannedDeparture(departure.snapshot())).toBe(false);
    } finally {
      updates = create(ui.UpdatesSnapshotSchema);
    }
  });

  test("requests at the same time share one race, then reuse the route without a handshake", async () => {
    const { transport, probes } = counted();
    const client = phone(transport);
    const before = requests;
    await Promise.all(Array.from({ length: 12 }, () => client.api.getOverview({})));
    await client.api.getOverview({});

    expect(requests - before).toBe(13);
    expect(probes.get(alive)).toBe(1);
    expect(Math.max(...probes.values())).toBe(1);
  });

  test("requests arriving while RPC headers are pending reuse the successful probe", async () => {
    const { transport, probes } = counted();

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [alive] },
      transport: {
        ...transport,
        async fetch(url, init, pin) {
          const response = await transport.fetch(url, init, pin);
          await Bun.sleep(150);

          return response;
        },
      },
    });

    const before = requests;
    const first = client.api.getOverview({});
    await Bun.sleep(50);
    await Promise.all([first, ...Array.from({ length: 12 }, () => client.api.getOverview({}))]);
    expect(requests - before).toBe(13);
    expect(probes.get(alive)).toBe(1);
  });

  test("a live pinned stream keeps its route and diagnostics beyond the old expiry and address refresh", async () => {
    const { transport, probes, resets } = counted();
    let saved: MobileConnection | undefined;

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [alive, "https://10.20.1.0:24443"], lastAddress: alive },
      transport,
      changed: (connection) => {
        saved = connection;
      },
    });

    const controller = new AbortController();
    const stream = client.api.watchOverview({}, { signal: controller.signal })[Symbol.asyncIterator]();

    try {
      expect((await stream.next()).done).toBe(false);
      // Sanitized pairings must be persisted even when their last working route stays the same.
      expect(saved?.addresses).toEqual([alive]);
      const diagnostics = client.diagnostics.snapshot();
      setSystemTime(new Date(Date.now() + 300_000));
      expect((await stream.next()).done).toBe(false);
      await client.api.getOverview({});
      expect(client.diagnostics.snapshot()).toBe(diagnostics);
      client.update({ fingerprint, addresses: [refused, alive, "https://10.20.1.0:24443"] });
      expect((await stream.next()).done).toBe(false);
      await client.api.getOverview({});
      expect(client.connection().addresses).toEqual([refused, alive]);
      expect(client.diagnostics.snapshot().active).toBe(alive);
      expect(probes.get(alive)).toBe(1);
      expect(probes.has(refused)).toBe(false);
      expect(resets()).toBe(0);
    } finally {
      setSystemTime();
      controller.abort();
      await stream.return?.();
    }
  });

  test("a request canceled while routes are probed doesn't stop the race for the next one", async () => {
    const { transport, probes } = counted();
    let saved: MobileConnection | undefined;
    const client = phone(transport, (connection) => (saved = connection));
    const canceled = new AbortController();
    const first = client.api.getOverview({}, { signal: canceled.signal });
    setTimeout(() => canceled.abort(), 50);
    await expect(first).rejects.toThrow();
    await client.api.getOverview({});

    expect(probes.get(silent)).toBe(1);
    expect(saved?.lastAddress).toBe(alive);
  });

  test("reset drops the chosen route and the pooled connections", async () => {
    const { transport, probes, resets } = counted();
    const client = phone(transport);
    await client.api.getOverview({});
    client.reset();
    await client.api.getOverview({});

    expect(resets()).toBe(1);
    expect(probes.get(alive)).toBe(2);
    expect(client.connection().lastAddress).toBe(alive);
  });

  test("tailnet IP bypasses broken MagicDNS even when the saved route is the hostname", async () => {
    const dns = "https://computer.tailnet.ts.net:23456";
    const ip = "https://100.64.0.9:23456";
    const real = nodePinnedTransport();
    const probes: string[] = [];

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [dns, ip], lastAddress: dns },
      transport: {
        ...real,
        probe(route, pin, signal, timeoutMs) {
          probes.push(route);

          return route === dns
            ? Promise.reject(new ProbeError("UnknownHostException"))
            : real.probe(alive, pin, signal, timeoutMs);
        },
        fetch: (_url, init, pin) => real.fetch(`${alive}/canopy.ui.v1.GatewayService/GetOverview`, init, pin),
      },
    });

    await client.api.getOverview({});
    expect(probes).toEqual([ip]);
    expect(client.diagnostics.snapshot().active).toBe(ip);
  });

  test("a phone outside the LAN reconnects after restart using a previously detected tailnet route", async () => {
    const port = computer.port;
    const ip = `https://100.64.0.9:${port}`;
    const dns = `https://computer.tailnet.ts.net:${port}`;
    const manual = `https://alias.tailnet.ts.net:${port}`;
    const addresses = [alive, ip, dns, manual];
    const file = join(tempDir("canopy-phone-routes-"), "routes.json");

    const client = routedMobileClient({
      connection: { fingerprint, addresses, lastAddress: alive },
      transport: nodePinnedTransport(),
      changed: (routes) => writeFileSync(file, JSON.stringify(routes)),
    });

    // The address list in an older pairing can already match the first annotated announcement.
    client.update({ fingerprint, addresses, detectedTailscaleAddresses: [ip, dns] });
    const discovered: MobileConnection = await Bun.file(file).json();
    expect(discovered.detectedTailscaleAddresses?.toSorted()).toEqual([ip, dns].toSorted());
    client.update({ fingerprint, addresses: [alive], disconnectedTailscalePort: port });
    const saved: MobileConnection = await Bun.file(file).json();
    expect(saved.addresses.toSorted()).toEqual([alive, ip, dns].toSorted());

    // On the phone's new network only the tailnet IP leads to the pinned listener.
    const pinned = nodePinnedTransport();
    const endpoint = (origin: string) => (origin === ip ? alive : refused);

    const restarted = routedMobileClient({
      connection: saved,
      transport: {
        ...pinned,
        probe: (origin, pin, signal, timeout) => pinned.probe(endpoint(origin), pin, signal, timeout),
        fetch: (input, init, pin) => {
          const url = new URL(input);

          return pinned.fetch(endpoint(url.origin) + url.pathname + url.search, init, pin);
        },
      },
    });

    const before = requests;
    await restarted.api.getOverview({});
    expect(requests).toBe(before + 1);
    expect(restarted.connection().lastAddress).toBe(ip);
  });

  test.each(["policy withdrawal", "port change"])("%s removes remembered tailnet routes", (change) => {
    const ip = `https://100.64.0.9:${computer.port}`;

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [alive, ip], detectedTailscaleAddresses: [ip], lastAddress: ip },
      transport: nodePinnedTransport(),
    });

    const lan = change === "port change" ? refused : alive;
    client.update({
      fingerprint,
      addresses: [lan],
      ...(change === "port change" && { disconnectedTailscalePort: Number(new URL(lan).port) }),
    });
    expect(client.connection().addresses).toEqual([lan]);
    expect(client.connection().lastAddress).toBeUndefined();
  });

  test("a manual address recovers a dead pairing, survives announcements and restart, and can be removed", async () => {
    const { transport, probes } = counted();
    const client = routedMobileClient({ connection: { fingerprint, addresses: [refused] }, transport });
    await expect(client.api.getOverview({})).rejects.toThrow("Cannot reach");
    expect(() => client.setManualAddress("http://gateway.invalid")).toThrow("HTTPS");
    expect(() => client.setManualAddress("https://gateway.invalid/private")).toThrow("HTTPS");

    client.setManualAddress(alive + "/");
    await client.api.getOverview({});
    expect(probes.get(refused)).toBe(1);
    expect(client.diagnostics.snapshot().active).toBe(alive);
    client.update({ fingerprint, addresses: [quiet, refused] });
    expect(client.diagnostics.snapshot().active).toBe(alive);

    const saved = client.connection();
    expect(saved.addresses).toEqual([quiet, refused]);
    expect(saved.manualAddress).toBe(alive);
    const restarted = routedMobileClient({ connection: saved, transport });
    await restarted.api.getOverview({});
    expect(restarted.diagnostics.snapshot().active).toBe(alive);
    expect(probes.get(quiet)).toBeUndefined();

    restarted.setManualAddress(undefined);
    expect(restarted.connection().lastAddress).toBeUndefined();
    expect(restarted.diagnostics.snapshot().routes.map((route) => route.address)).toEqual([quiet, refused]);
  });

  test("a pin mismatch on a manual address falls back to the paired routes without retrying the pin", async () => {
    const wrong = "https://changed.invalid:23456";
    const real = nodePinnedTransport();
    let pinChecks = 0;

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [refused, alive], manualAddress: wrong },
      transport: {
        ...real,
        probe(route, pin, signal, timeoutMs) {
          if (route === wrong) {
            pinChecks++;

            return real.probe(alive, "f".repeat(64), signal, timeoutMs);
          }

          return real.probe(route, pin, signal, timeoutMs);
        },
      },
    });

    await client.api.getOverview({});
    expect(pinChecks).toBe(1);
    expect(client.diagnostics.snapshot().routes.find((route) => route.address === wrong)?.outcome).toBe("pin");
    expect(client.diagnostics.snapshot().routes.find((route) => route.address === refused)?.outcome).toBe("refused");
  });

  test("an RPC whose response is lost is never replayed on another route", async () => {
    const real = nodePinnedTransport();

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [alive, refused] },
      transport: {
        ...real,
        async fetch(url, init, pin) {
          const response = await real.fetch(url, init, pin);
          await response.arrayBuffer();
          throw new ProbeError("SocketTimeoutException");
        },
      },
    });

    const before = requests;
    await expect(client.api.getOverview({})).rejects.toThrow();
    expect(requests - before).toBe(1);
    expect(client.diagnostics.snapshot().routes.find((route) => route.address === alive)?.phase).toBe("request");
    expect(client.diagnostics.snapshot().routes.find((route) => route.address === alive)?.outcome).toBe("timeout");
  });

  test("a body failure after headers invalidates the route without replay", async () => {
    const real = nodePinnedTransport();

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [alive] },
      transport: {
        ...real,
        async fetch(url, init, pin) {
          const response = await real.fetch(url, init, pin);
          await response.arrayBuffer();

          return new Response(
            new ReadableStream({
              start(controller) {
                controller.error(new ProbeError("SocketTimeoutException"));
              },
            }),
            { status: response.status, headers: response.headers },
          );
        },
      },
    });

    const before = requests;
    await expect(client.api.getOverview({})).rejects.toThrow();
    expect(requests - before).toBe(1);
    expect(client.diagnostics.snapshot().active).toBeUndefined();
    expect(client.diagnostics.snapshot().routes[0]?.outcome).toBe("timeout");
  });

  test("reset during a blackholed race cancels it and ignores its late results", async () => {
    const { transport, probes } = counted();
    const client = phone(transport);
    const before = requests;
    const abandoned = client.api.getOverview({}).catch(() => undefined);
    await Bun.sleep(50);
    client.reset();
    await client.api.getOverview({});
    await abandoned;
    expect(requests - before).toBe(1);
    expect(probes.get(silent)).toBe(2);
    expect(client.diagnostics.snapshot().active).toBe(alive);
    expect(client.diagnostics.snapshot().pending).toBe(false);
  });

  test("blackholed routes share one bounded recovery window", async () => {
    const { transport } = counted();

    const client = routedMobileClient({
      connection: { fingerprint, addresses: [silent, refused, quiet] },
      transport,
    });

    const started = performance.now();
    await expect(client.api.getOverview({})).rejects.toThrow("Cannot reach this computer securely");
    expect(performance.now() - started).toBeLessThan(12_000);
    expect(client.diagnostics.snapshot().pending).toBe(false);
    expect(client.diagnostics.snapshot().routes.filter((route) => route.outcome === "timeout")).toHaveLength(2);
  }, 15_000);
});
