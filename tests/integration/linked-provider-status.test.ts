import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ProviderProfileSchema, ui } from "@canopy/contracts";
import { SANDBOX_PROFILES_CAPABILITY } from "@canopy/domain/sandbox-profiles";
import { qualifyId } from "@canopy/domain/computers";
import { dockerAvailable } from "@canopy/db/testing";
import { applyWorkerConfig } from "@canopy/worker/config";
import { configComputer, editInstance, instanceOf, pairConfig, type ConfigComputer } from "./support/config-sync.ts";
import { eventually } from "./support/gateway.ts";

const wait = async (predicate: () => Promise<boolean>) =>
  expect(await eventually(predicate, Boolean, 20_000)).toBe(true);

describe.skipIf(!dockerAvailable)("linked provider reports come from the worker's home", () => {
  let a: ConfigComputer;
  let b: ConfigComputer;

  beforeAll(async () => {
    a = await configComputer("MacBook");
    b = await configComputer("Mac Studio");
    await pairConfig(a, b);
    await editInstance(a, Provider.CLAUDE, "native", {
      label: "Proxy",
      kind: ProviderProfileKind.CLIPROXYAPI,
      baseUrl: "http://127.0.0.1:18317",
      apiKey: "fixture-proxy-key",
    });
    await wait(async () => (await instanceOf(b, Provider.CLAUDE, "native"))?.label === "Proxy");
  }, 90_000);

  afterAll(async () => {
    await Promise.allSettled([a?.close(), b?.close()]);
  }, 30_000);

  async function report(computer: ConfigComputer, version: string) {
    await wait(
      async () =>
        computer.gateway.worker.configs
          .at(-1)
          ?.profiles.some((p) => p.providers.includes(Provider.CLAUDE) && p.kind === ProviderProfileKind.CLIPROXYAPI) ??
        false,
    );
    const config = computer.gateway.worker.configs.at(-1)!;

    const applied = applyWorkerConfig(config, {
      which: (command) => `/fixture/${command}`,
      version: () => version,
      realDirectory: (path) => path,
    });

    computer.gateway.worker.link.send({ case: "configApplied", value: applied.report });
    await wait(async () => (await instanceOf(computer, Provider.CLAUDE, "native"))?.workers[0]?.version === version);
  }

  test("both overviews preserve auth, version, connection and check time for the remote proxy", async () => {
    await report(a, "2.1.318");
    await report(b, "2.1.319");

    for (const [viewer, home] of [
      [a, b],
      [b, a],
    ]) {
      const local = (await instanceOf(home!, Provider.CLAUDE, "native"))!.workers[0]!;

      const remote = await eventually(
        async () =>
          (await viewer!.gateway.api.getOverview({})).workers
            .find((w) => w.id === qualifyId(home!.gateway.workerId, home!.node))
            ?.providerInstances.find((i) => i.harness === Provider.CLAUDE && i.id === "native"),
        (instance) => instance?.status?.version === local.version,
        20_000,
      );

      expect(remote?.status).toEqual({ ...local, workerId: qualifyId(home!.gateway.workerId, home!.node) });
      expect(remote?.status).toMatchObject({
        reported: true,
        available: true,
        authenticated: true,
        auth: "endpoint key",
        kind: ProviderProfileKind.CLIPROXYAPI,
        synced: true,
      });
      expect(remote?.status?.checkedAt).toBeDefined();
    }
  }, 30_000);

  test("a home worker override is reported independently of the viewer's shared instance", async () => {
    const proxy = (
      await b.gateway.api.saveProxy({
        name: "Worker proxy",
        kind: "cliproxyapi",
        baseUrl: "http://127.0.0.1:18318",
        secret: "fixture-worker-key",
      })
    ).proxy!;

    await b.gateway.api.setInstanceWorker({
      harness: Provider.CLAUDE,
      id: "native",
      workerId: b.gateway.workerId,
      overrides: { proxyId: proxy.id },
    });
    await wait(async () => (await a.gateway.api.listProxies({})).proxies.some((p) => p.id === proxy.id));
    await wait(
      async () =>
        b.gateway.worker.configs
          .at(-1)
          ?.profiles.some((p) => p.providers.includes(Provider.CLAUDE) && p.baseUrl === "http://127.0.0.1:18318") ??
        false,
    );
    await report(b, "2.1.320");

    const remote = await eventually(
      async () =>
        (await a.gateway.api.getOverview({})).workers
          .find((w) => w.nodeId === b.node)
          ?.providerInstances.find((i) => i.harness === Provider.CLAUDE && i.id === "native")?.status,
      (status) => status?.version === "2.1.320",
      20_000,
    );

    expect(remote?.overrides?.proxyId).toBe(proxy.id);
    expect(remote?.version).toBe("2.1.320");
    expect(remote?.auth).toBe("endpoint key");
    expect(remote?.kind).toBe(ProviderProfileKind.CLIPROXYAPI);
    expect((await instanceOf(a, Provider.CLAUDE, "native"))?.workers[0]?.overrides?.proxyId).toBe("");
  }, 30_000);

  test("linked sandbox choices use only public profile reports, including the committed offline mirror", async () => {
    const { workerId, workerCredential } = b.gateway;
    b.gateway.worker.link.close();

    const worker = await b.gateway.connect(workerId, workerCredential, "linux", {
      hello: { capabilities: [SANDBOX_PROFILES_CAPABILITY] },
    });

    const config = await eventually(
      async () => worker.configs.at(-1),
      (value) => Boolean(value),
    );

    expect(config).toBeDefined();
    const support = { offline: true, domains: false, domainsReason: "Only offline commands are supported." };
    const instance = { id: "native", providers: [Provider.CODEX], available: true };

    const expected = create(ProviderProfileSchema, { ...instance, sandboxSupport: support });

    const profileOf = (remote: ui.Worker | undefined) =>
      remote?.profiles.find((p) => p.id === "native" && p.providers.includes(Provider.CODEX));

    const home = async () => (await b.gateway.api.getOverview({})).workers.find((w) => w.id === workerId);

    const remote = async () =>
      (await a.gateway.api.getOverview({})).workers.find((w) => w.id === qualifyId(workerId, b.node));

    const readMirror = async () =>
      (await a.links.mirror.overview(b.node)).workers.find((w) => w.id === qualifyId(workerId, b.node));

    // Commit the worker's initial report before its capabilities change at this same config revision.
    await wait(async () => (await readMirror())?.os === "linux" && (await home())?.appliedVersion === config!.version);

    worker.link.send({
      case: "configApplied",
      value: {
        applied: true,
        version: config!.version,
        profiles: [
          {
            ...instance,
            sandboxSupport: support,
            endpoint: "https://example.invalid",
            privateHomePath: "/fixture/private",
          },
        ],
      },
    });

    await wait(async () => profileOf(await home())?.privateHomePath === "/fixture/private");
    await wait(async () => profileOf(await remote())?.sandboxSupport?.offline === true);
    expect(profileOf(await remote())).toEqual(expected);

    await wait(async () => profileOf(await readMirror())?.sandboxSupport?.domainsReason === support.domainsReason);
    expect(profileOf(await readMirror())).toEqual(expected);

    // A fresh home read supplies the legacy fallback after disconnect, independently of the durable mirror.
    a.links.reads.forget(b.node, new Set(["GetOverview"]));
    const method = ui.GatewayService.method.getOverview;
    const request = create(ui.GetOverviewRequestSchema);
    await wait(async () => {
      await remote();

      return a.links.reads.state(b.node, method, request) === "fresh";
    });
    await b.links.close();
    await wait(async () => !a.links.reachable().includes(b.node));
    const offline = await remote();
    expect(offline?.online).toBe(false);
    expect(profileOf(offline)).toEqual(expected);

    // Earlier mirror formats omitted profiles. Dropping the volatile read should restore that absence.
    const mirror = (await a.links.mirror.state(b.node))!;
    const older = fromBinary(ui.GetOverviewResponseSchema, mirror.overview!);

    for (const entry of older.workers) entry.profiles = [];
    await a.store.query(
      "UPDATE computer_mirror_state SET overview=$3 WHERE owner_user_id=$1::uuid AND origin_node_id=$2",
      [a.gateway.userId, b.node, toBinary(ui.GetOverviewResponseSchema, older)],
    );
    expect(profileOf(await remote())).toEqual(expected);
    a.links.reads.forget(b.node);
    expect(profileOf(await remote())).toBeUndefined();
    await a.store.query(
      "UPDATE computer_mirror_state SET overview=$3 WHERE owner_user_id=$1::uuid AND origin_node_id=$2",
      [a.gateway.userId, b.node, mirror.overview!],
    );
    expect(profileOf(await remote())).toEqual(expected);
  }, 60_000);
});
