import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Message } from "@bufbuild/protobuf";
import { dockerAvailable } from "@canopy/db/testing";
import { Provider, ui } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { eventually } from "./support/gateway.ts";
import { linkedTimeouts } from "./support/linked-timeouts.ts";
import { GATEWAY_RPC_POLICY } from "../../apps/gateway/src/api/gateway-rpc-policy.ts";
import { SERVED, WORKER_SETTINGS } from "../../apps/gateway/src/computers/remote-policy.ts";

test("gateway policies cover the contract and restrict which actions a linked home may serve", () => {
  expect(Object.keys(GATEWAY_RPC_POLICY).sort()).toEqual(ui.GatewayService.methods.map((m) => m.localName).sort());
  expect(GATEWAY_RPC_POLICY.getComposerDraftDelivery.routing).toBe("serveHere");
  expect(SERVED.has("GetComposerDraftDelivery")).toBe(true);
  expect(SERVED.has("SaveComposerDraft")).toBe(false);
  expect(WORKER_SETTINGS.has("InstallAcpRegistryAgent")).toBe(true);
  expect(SERVED.has("StartProviderLogin")).toBe(false);
  expect(SERVED.has("ResetThreadBrowser")).toBe(false);
  expect(SERVED.has("CreativeEdit")).toBe(false);
  expect(GATEWAY_RPC_POLICY.watchDiagnosticsLogSource.auth).toBe("localServiceOnly");
  expect(SERVED.has("WatchDiagnosticsLogSource")).toBe(false);
});

describe.skipIf(!dockerAvailable)("reads and pushed changes across linked homes", () => {
  let f: Awaited<ReturnType<typeof linkedTimeouts>>;
  const calls = () => f.requests.get("ListModels") ?? 0;
  /** Linked reads this computer starts for ListModels (a refused or failing one still costs a peer request). */
  let reads = 0;

  beforeAll(async () => {
    f = await linkedTimeouts();
    const read = f.la.reads.read.bind(f.la.reads);

    f.la.reads.read = (node, method, ...rest) => {
      if (method.name === "ListModels") reads++;

      return read(node, method, ...rest);
    };
  }, 90_000);
  afterAll(async () => {
    await f?.close();
  }, 30_000);

  test("a local worker's catalog makes no linked-home RPC; a qualified worker reaches only its home", async () => {
    const before = calls();
    reads = 0;

    for (let n = 0; n < 5; n++) {
      const local = await f.a.api.listModels({ workerId: f.a.workerId });
      expect(local.workers.map((w) => w.workerId)).toEqual([f.a.workerId]);
    }

    expect(reads).toBe(0);
    expect(calls()).toBe(before);

    const remoteWorker = qualifyId(f.b.workerId, f.node);
    const remote = await f.a.api.listModels({ workerId: remoteWorker });
    expect(remote.workers.map((w) => w.workerId)).toEqual([remoteWorker]);
    expect(calls()).toBe(before + 1);
  });

  test("an unscoped catalog still includes every reachable home", async () => {
    const all = await eventually(
      () => f.a.api.listModels({}),
      (response) => response.workers.some((w) => w.workerId === qualifyId(f.b.workerId, f.node)),
    );

    expect(new Set(all.workers.map((w) => w.workerId))).toEqual(
      new Set([f.a.workerId, qualifyId(f.b.workerId, f.node)]),
    );
  });

  test("a linked home's bot changes reach this computer's subscribers with qualified ids", async () => {
    const abort = new AbortController();
    const updates: ui.OverviewUpdate[] = [];

    const reading = (async () => {
      for await (const update of f.a.api.watchOverview({}, { signal: abort.signal })) updates.push(update);
    })().catch(() => {});

    try {
      const pushed = await eventually(
        async () => updates.flatMap((u) => (u.change.case === "feeds" ? [u.change.value.pushed] : [])).at(-1),
        (feeds) => !!feeds?.includes("bots"),
        10_000,
      );

      expect(pushed).toContain("bots");

      const bot = (
        await f.b.api.createBot({
          clientRequestId: crypto.randomUUID(),
          configuration: {
            name: "Studio bot",
            shape: "round",
            color: "#22aaff",
            provider: Provider.CODEX,
            providerInstance: "native",
            model: "gpt-6.1-sol",
            workerId: f.b.workerId,
          },
        })
      ).bot!;

      const remote = qualifyId(bot.id, f.node);

      const seen = await eventually(
        async () => updates.find((u) => u.change.case === "bot" && u.change.value.id === remote),
        Boolean,
        5000,
      );

      expect(seen?.change.case).toBe("bot");
      await f.b.api.deleteBot({ botId: bot.id });

      const removed = await eventually(
        async () => updates.some((u) => u.change.case === "botRemoved" && u.change.value === remote),
        Boolean,
        5000,
      );

      expect(removed).toBe(true);
    } finally {
      abort.abort();
      await reading;
    }
  }, 30_000);

  test("only the changed peer response announces a linked read completion", async () => {
    const requests = () => f.requests.get("ListSchedules") ?? 0;
    const before = requests();
    let announcements = 0;

    const stop = f.la.reads.subscribe((method) => {
      if (method === "ListSchedules") announcements++;
    });

    const originalRead = f.la.reads.read;
    const read = originalRead.bind(f.la.reads);
    const responses: Promise<[PromiseSettledResult<Message>]>[] = [];
    f.la.reads.read = (node, method, request, load, ...options) =>
      read(
        node,
        method,
        request,
        (signal) => {
          const response = load(signal);

          // PeerReads awaits the original promise and publishes before this aggregate can resume the test.
          if (node === f.node && method.name === "ListSchedules") responses.push(Promise.allSettled([response]));

          return response;
        },
        ...options,
      );

    try {
      await f.a.api.listSchedules({});
      const initial = (await responses[0])?.[0];
      expect(initial?.status).toBe("fulfilled");
      expect(requests()).toBe(before + 1);
      expect(announcements).toBe(1);

      f.stall();
      f.la.reads.due(f.node, "ListSchedules");
      await f.a.api.listSchedules({});

      const arrived = await eventually(
        async () => requests(),
        (count) => count === before + 2,
      );

      expect(arrived).toBe(before + 2);
      f.resume();

      expect((await responses[1])?.[0]).toEqual(initial);
      expect(announcements).toBe(1);
    } finally {
      f.resume();
      f.la.reads.read = originalRead;
      await Promise.all(responses);
      stop();
    }
  }, 20_000);
});
