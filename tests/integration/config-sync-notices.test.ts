import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { computerLink as link, Provider, ProviderProfileKind } from "@canopy/contracts";
import { wireItem } from "../../apps/gateway/src/config-sync/merge.ts";
import { emptyRecord, type ConfigRow } from "../../apps/gateway/src/config-sync/persistence.ts";
import {
  configComputer,
  editInstance,
  instanceOf,
  pairConfig,
  secretsOf,
  type ConfigComputer,
} from "./support/config-sync.ts";
import { eventually } from "./support/gateway.ts";

const wait = async (predicate: () => Promise<boolean>) =>
  expect(await eventually(predicate, Boolean, 20_000)).toBe(true);

describe("configuration notices, recovery, and agent-tool defaults", () => {
  let a: ConfigComputer;
  let b: ConfigComputer;

  beforeAll(async () => {
    a = await configComputer("Computer A");
    b = await configComputer("Computer B");

    for (const computer of [a, b]) {
      await computer.update({
        timezone: "Europe/Warsaw",
        ...(computer === a && { general: { confirmDelete: true }, cliUpdates: { intervalMinutes: 360 } }),
      });
      await editInstance(computer, Provider.CLAUDE, "native", {
        label: "Proxy",
        kind: ProviderProfileKind.CLIPROXYAPI,
        baseUrl: "http://127.0.0.1:18317",
        apiKey: "fixture-identical-key",
        env: [{ name: "FIXTURE_SECRET", secret: true, value: "fixture-identical-env" }],
      });
    }

    await pairConfig(a, b);
    await wait(async () => (await a.links.snapshot()).configGroup.length === 2);
    await wait(async () => (await b.links.snapshot()).configGroup.length === 2);
    await wait(async () => {
      const fields = async (computer: ConfigComputer) =>
        computer.store.query("SELECT fields FROM config_items WHERE kind='instance' AND global_id='claude:native'");

      return JSON.stringify(await fields(a)) === JSON.stringify(await fields(b));
    });
  }, 90_000);
  afterAll(async () => {
    await Promise.allSettled([a?.close(), b?.close()]);
  }, 30_000);

  test("identical settings, proxy keys and environment secrets produce no notices", async () => {
    for (const computer of [a, b]) {
      expect(
        await computer.store.query("SELECT id FROM config_history WHERE kind NOT IN ('worker','computer')"),
      ).toEqual([]);
      expect((await computer.links.snapshot()).configNotices).toEqual([]);
    }

    const onA = await secretsOf(a);
    const onB = await secretsOf(b);
    expect(onA.length).toBeGreaterThan(0);
    expect(onB.length).toBeGreaterThan(0);
    expect(onA.some((x) => onB.some((y) => Buffer.from(x.ciphertext).equals(Buffer.from(y.ciphertext))))).toBe(false);
  });

  test("an edit and a restart do not manufacture differences", async () => {
    await a.update({ timezone: "Asia/Tokyo" });
    await wait(async () => (await b.settings()).timezone === "Asia/Tokyo");
    await b.restart();
    await wait(async () => (await b.links.snapshot()).configGroup.length === 2);

    for (const computer of [a, b]) expect((await computer.links.snapshot()).configNotices).toEqual([]);
  }, 40_000);

  test("version skew and tied HLC wall times preserve equal JSON values; routes stay local", async () => {
    const nodes = [a.node, b.node].sort();
    const wall = Date.now() + 1000;
    const row = emptyRecord("future_kind", "equal-future");
    row.schema_version = 2;
    row.fields["choice"] = { value: { first: 1, second: 2 }, hlc: `${wall}.0.${nodes[0]}`, prev: "" };
    await a.links.config!.receive(b.node, create(link.ConfigUpdateSchema, { items: [wireItem(row)] }), () => true);
    row.fields["choice"] = { value: { second: 2, first: 1 }, hlc: `${wall}.0.${nodes[1]}`, prev: "" };
    await a.links.config!.receive(b.node, create(link.ConfigUpdateSchema, { items: [wireItem(row)] }), () => true);

    const stored = (
      await a.store.query<ConfigRow>("SELECT * FROM config_items WHERE kind='future_kind'", [], undefined, {
        json: ["fields", "deleted"],
      })
    )[0]!;

    expect(stored.schema_version).toBe(2);
    expect(stored.unsupported).toBe("Not supported on this computer");
    expect(stored.fields["choice"]?.value).toEqual({ first: 1, second: 2 });
    expect(await a.store.query("SELECT id FROM config_history WHERE kind='future_kind'")).toEqual([]);
    await a.store.query(
      `UPDATE computer_routes SET last_success=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'),latency_ms=12 WHERE owner_user_id=$1`,
      [a.gateway.userId],
    );
    expect(await a.store.query("SELECT * FROM config_items WHERE kind='computer_route'")).toEqual([]);
    expect((await a.links.snapshot()).configNotices).toEqual([]);
  }, 30_000);

  test("propagates nested agent-tool defaults, explicit false and resets to absent optional fields", async () => {
    await a.update({
      agentToolDefaults: {
        browser: { viewportWidth: 1280, viewportHeight: 800, colorScheme: "dark", showWindow: true },
        desktop: { app: "Canopy", allowPhysicalInput: true },
        device: { platform: "apple", allowBoot: false, acquireTimeoutSeconds: 30 },
      },
    });

    const saved = await eventually(
      async () => (await b.settings()).agentToolDefaults,
      (value) =>
        value?.browser?.viewportWidth === 1280 &&
        value?.device?.allowBoot === false &&
        value?.desktop?.app === "Canopy",
      20_000,
    );

    expect(saved?.browser).toMatchObject({
      viewportWidth: 1280,
      viewportHeight: 800,
      colorScheme: "dark",
      showWindow: true,
    });
    expect(saved?.device).toMatchObject({ platform: "apple", allowBoot: false, acquireTimeoutSeconds: 30 });
    expect(saved?.desktop).toMatchObject({ app: "Canopy", allowPhysicalInput: false });
    await a.update({ agentToolDefaults: {} });

    const reset = await eventually(
      async () => (await b.settings()).agentToolDefaults,
      (value) =>
        value?.browser?.viewportWidth === undefined &&
        value?.device?.allowBoot === undefined &&
        value?.desktop?.app === "" &&
        value?.desktop?.allowPhysicalInput === false,
      20_000,
    );

    expect(reset?.browser).toMatchObject({ colorScheme: "", showWindow: false });
    expect(reset?.browser?.viewportHeight).toBeUndefined();
    expect(reset?.device?.platform).toBe("");
    expect(reset?.device?.acquireTimeoutSeconds).toBeUndefined();
    await b.restart();
    await wait(async () => (await a.links.snapshot()).configGroup.length === 2);
    const restarted = (await b.settings()).agentToolDefaults;
    expect(restarted?.device?.allowBoot).toBeUndefined();
    expect(restarted?.browser?.viewportWidth).toBeUndefined();
    expect(restarted?.desktop?.allowPhysicalInput).toBe(false);
  }, 60_000);

  test("one divergent field produces one notice, then clears when its old value becomes current", async () => {
    await a.sharing(b.node, false);
    await wait(async () => !(await b.store.peer(a.node))?.peer_share_config);
    await editInstance(a, Provider.CLAUDE, "native", { label: "Name A" });
    await editInstance(b, Provider.CLAUDE, "native", { label: "Name B" });
    await a.sharing(b.node, true);
    await wait(
      async () =>
        (await a.links.snapshot()).configNotices.length === 1 && (await b.links.snapshot()).configNotices.length === 1,
    );

    for (const computer of [a, b]) {
      const notices = (await computer.links.snapshot()).configNotices;
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ kind: "instance", field: "label", reason: "choice" });
    }

    const old = JSON.parse((await a.links.snapshot()).configNotices[0]!.value);
    await editInstance(a, Provider.CLAUDE, "native", { label: old });
    await wait(async () => (await instanceOf(b, Provider.CLAUDE, "native"))?.label === old);

    await wait(
      async () =>
        (await a.links.snapshot()).configNotices.length === 0 && (await b.links.snapshot()).configNotices.length === 0,
    );
  }, 40_000);

  test("equal notices left by older releases clear automatically and remain handled after restart", async () => {
    await a.store.query(
      `INSERT INTO config_history(owner_user_id,kind,global_id,field,value,hlc,node_id,notice_node_id,reason)
      SELECT config_items.owner_user_id,config_items.kind,config_items.global_id,f.key,f.value->'value',f.value->>'hlc',$2,$2,'merged'
      FROM config_items, json_each(config_items.fields) AS f
      WHERE config_items.owner_user_id=$1 AND config_items.kind='settings' ON CONFLICT DO NOTHING`,
      [a.gateway.userId, b.node],
    );
    expect((await a.links.snapshot()).configNotices).toEqual([]);
    const states = await a.store.query<{ state: string }>("SELECT state FROM config_history WHERE kind='settings'");
    expect(states.length).toBeGreaterThan(10);
    expect(states.every((s) => s.state === "dismissed")).toBe(true);
    await a.restart();
    expect((await a.links.snapshot()).configNotices).toEqual([]);
  }, 40_000);

  test("a secret notice clears when its plaintext is restored under a new token and ciphertext", async () => {
    await wait(async () => (await a.links.snapshot()).configGroup.length === 2);
    await a.sharing(b.node, false);
    await wait(async () => !(await b.store.peer(a.node))?.peer_share_config);
    await editInstance(a, Provider.CLAUDE, "native", {
      env: [{ name: "FIXTURE_SECRET", secret: true, value: "fixture-value-a" }],
    });
    await editInstance(b, Provider.CLAUDE, "native", {
      env: [{ name: "FIXTURE_SECRET", secret: true, value: "fixture-value-b" }],
    });
    await a.sharing(b.node, true);
    await wait(
      async () =>
        (await a.links.snapshot()).configNotices.length === 1 && (await b.links.snapshot()).configNotices.length === 1,
    );
    expect((await a.links.snapshot()).configNotices[0]?.value).toBe("A different key");

    const [lost] = await a.store.query<{ node_id: string }>(
      "SELECT node_id FROM config_history WHERE state='open' AND field='env.FIXTURE_SECRET'",
    );

    expect([a.node, b.node]).toContain(lost!.node_id);
    await editInstance(a, Provider.CLAUDE, "native", {
      env: [
        {
          name: "FIXTURE_SECRET",
          secret: true,
          value: lost!.node_id === a.node ? "fixture-value-a" : "fixture-value-b",
        },
      ],
    });
    await wait(
      async () =>
        (await a.links.snapshot()).configNotices.length === 0 && (await b.links.snapshot()).configNotices.length === 0,
    );
  }, 40_000);
});
