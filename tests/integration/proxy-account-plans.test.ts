import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { proxyCapacityGroups } from "@canopy/domain/proxy-capacity";
import { GatewayStore, InstanceStore } from "@canopy/gateway/store";
import { Effect } from "effect";
import { failure, startTestGateway, type TestGateway } from "./support/gateway.ts";

const Plan = ui.ProxyAccountPlan;
let detected = "";
let present = true;
let email = "account@example.test";
let index = "initial-index";
let now = Date.now();

const management = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () =>
    Response.json({
      files: present
        ? [
            {
              id: "claude-account.json",
              auth_index: index,
              provider: "claude",
              email,
              plan_type: detected,
              status: "active",
              quota: {
                observed_at: new Date(now).toISOString(),
                signals: {
                  "anthropic-ratelimit-unified-7d-utilization": "0.5",
                  "anthropic-ratelimit-unified-7d-reset": String(Math.floor(now / 1000) + 86400),
                },
              },
            },
          ]
        : [],
    }),
});

let gw: TestGateway;
let proxyId: string;

function fresh() {
  now += 10_000;

  return gw.api.refreshProxyAccounts({ id: proxyId, force: true });
}

describe("manual proxy plans through the gateway", () => {
  beforeAll(async () => {
    gw = await startTestGateway({ proxyAccountsClock: () => new Date(now) });

    const saved = await gw.api.saveProxy({
      name: "Plans",
      kind: "cliproxyapi",
      baseUrl: `http://127.0.0.1:${management.port}`,
      managementKey: "fixture-management-key",
      secret: "fixture-inference-secret",
    });

    proxyId = saved.proxy!.id;
  }, 60_000);
  afterAll(async () => {
    await gw?.close();
    await management.stop(true);
  });

  test("setting, refresh, later detection, clearing, capacity and owner isolation", async () => {
    const initial = await gw.api.refreshProxyAccounts({ id: proxyId, force: true });
    const account = initial.accounts[0]!;
    const request = { proxyId, accountKey: account.planKey, plan: Plan.ULTRA };
    expect(account.plan).toBe(Plan.UNSPECIFIED);
    expect(proxyCapacityGroups(initial.accounts)[0]?.windows[0]?.total).toBe(1);

    const manual = await gw.api.setProxyAccountPlan(request);
    expect(manual.accounts[0]).toMatchObject({
      plan: Plan.ULTRA,
      manualPlan: Plan.ULTRA,
      detectedPlan: Plan.UNSPECIFIED,
    });
    expect(proxyCapacityGroups(manual.accounts)[0]?.windows[0]).toMatchObject({ total: 10, remaining: 5 });
    expect((await gw.api.listProxies({})).proxies[0]?.accounts?.accounts[0]?.manualPlan).toBe(Plan.ULTRA);

    // Token refresh can change the email and runtime index; the auth file's ID remains stable.
    email = "renamed-and-long-account@example.test";
    index = "refreshed-index";
    detected = "pro";
    const refreshed = await fresh();
    expect(refreshed.accounts[0]).toMatchObject({
      planKey: account.planKey,
      plan: Plan.ULTRA,
      detectedPlan: Plan.PRO,
      manualPlan: Plan.ULTRA,
    });
    expect(proxyCapacityGroups(refreshed.accounts)[0]?.windows[0]?.total).toBe(10);

    const team = await gw.api.setProxyAccountPlan({ ...request, plan: Plan.TEAM });
    expect(proxyCapacityGroups(team.accounts)[0]?.windows[0]).toMatchObject({ total: 5, remaining: 2.5 });

    const other = await gw.runtime.runPromise(
      GatewayStore.use((s) => s.ensureUser("other-plans@example.test", "Other")),
    );

    const foreign = create(ui.SetProxyAccountPlanRequestSchema, request);
    expect(await gw.runtime.runPromise(InstanceStore.use((s) => s.listProxies(other)))).toEqual([]);
    expect(
      await gw.runtime.runPromise(InstanceStore.use((s) => s.proxyManagement(other, proxyId)).pipe(Effect.flip)),
    ).toMatchObject({ message: "proxy not found" });
    expect(
      await gw.runtime.runPromise(InstanceStore.use((s) => s.setProxyAccountPlan(other, foreign)).pipe(Effect.flip)),
    ).toMatchObject({ message: "proxy not found" });
    expect(await failure(gw.api.setProxyAccountPlan({ ...request, plan: Plan.PRO_500 }))).toContain(
      "Choose a plan available for this provider",
    );
    expect(await failure(gw.api.setProxyAccountPlan({ ...request, accountKey: "missing" }))).toContain(
      "Account not found",
    );

    const automatic = await gw.api.setProxyAccountPlan({ ...request, plan: Plan.UNSPECIFIED });
    expect(automatic.accounts[0]).toMatchObject({ plan: Plan.PRO, detectedPlan: Plan.PRO });
    expect(automatic.accounts[0]?.manualPlan).toBeUndefined();
    expect(proxyCapacityGroups(automatic.accounts)[0]?.windows[0]?.total).toBe(1);
    await gw.api.setProxyAccountPlan(request);
    present = false;
    expect((await fresh()).accounts).toEqual([]);
    expect(await failure(gw.api.setProxyAccountPlan(request))).toContain("Account not found");
  });
});
