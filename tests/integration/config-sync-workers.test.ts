import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { createClient, createRouterTransport } from "@connectrpc/connect";
import { computerLink, Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { nodeRef } from "@canopy/domain/computers";
import { ACP_THREADS_CAPABILITY, PROVIDER_SETTINGS_CAPABILITY } from "@canopy/domain/release/protocol";
import { uiRoutes } from "@canopy/gateway/api";
import { GatewayStore } from "@canopy/gateway/store";
import { isBigInt } from "@canopy/testing";
import { Schema } from "effect";
import { PROJECT_CONNECTOR_ACCESS } from "../../apps/gateway/src/computers/capabilities.ts";
import { configAllowed } from "../../apps/gateway/src/computers/runtime-config.ts";
import { linkedMessage, methodNamed } from "../../apps/gateway/src/computers/remote.ts";
import { single } from "../../apps/gateway/src/api/routed-context.ts";
import { wireItem } from "../../apps/gateway/src/config-sync/merge.ts";
import type { ConfigRow } from "../../apps/gateway/src/config-sync/persistence.ts";
import { readDeleted, readFields } from "../../apps/gateway/src/config-sync/record-query.ts";
import { decryptSecret } from "@canopy/db/secrets";
import { versionKey } from "../../apps/gateway/src/config-sync/secrets.ts";
import { configComputer, createInstance, instanceOf, pairConfig, type ConfigComputer } from "./support/config-sync.ts";
import { eventually, failure } from "./support/gateway.ts";

const KEY = "sk-worker-own-key-never-leaves-b-4242";

const wait = async (predicate: () => Promise<boolean> | boolean, timeoutMs = 20_000) =>
  expect(await eventually(async () => predicate(), Boolean, timeoutMs)).toBe(true);

const json = <T>(value: T) => JSON.stringify(value, (_name, v) => (isBigInt(v) ? v.toString() : v));

const records = async (c: ConfigComputer) => (await c.gateway.api.listWorkerRecords({})).records;

type RawConfigRow = Omit<ConfigRow, "fields" | "deleted" | "revision"> & {
  fields: string;
  deleted: string;
  revision: number | string;
};

const parseConfigRow = ({ fields, deleted, revision, ...rest }: RawConfigRow): ConfigRow => ({
  ...rest,
  revision: String(revision),
  fields: readFields(fields),
  deleted: readDeleted(deleted),
});

const decodeAuditDetails = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ method: Schema.String, node: Schema.String })),
);

const audits = async (c: ConfigComputer, action: string, worker: string) =>
  (
    await c.store.query<{ details: string }>(
      "SELECT details FROM audit_log WHERE actor_user_id=$1 AND action=$2 AND target_id=$3",
      [c.gateway.userId, action, worker],
    )
  ).map((r) => ({ details: decodeAuditDetails(r.details) }));

const row = async (c: ConfigComputer, id: string) => {
  const raw = (
    await c.store.query<RawConfigRow>(
      "SELECT * FROM config_items WHERE owner_user_id=$1 AND kind='worker' AND global_id=$2",
      [c.gateway.userId, id],
    )
  )[0];

  return raw ? parseConfigRow(raw) : undefined;
};

test("an older linked home refuses CLI settings and accepts ordinary worker edits", async () => {
  const caller = await configComputer("Current computer");
  let home: ConfigComputer | undefined;

  try {
    const capabilities = caller.links.hello().capabilities;
    expect(capabilities).toContain(PROVIDER_SETTINGS_CAPABILITY);

    const legacy = await configComputer(
      "Older computer",
      capabilities.filter(
        (capability) =>
          ![ACP_THREADS_CAPABILITY, PROVIDER_SETTINGS_CAPABILITY, PROJECT_CONNECTOR_ACCESS].includes(capability),
      ),
    );

    home = legacy;
    await pairConfig(caller, legacy);
    await wait(() => configAllowed(caller.links, legacy.node) && configAllowed(legacy.links, caller.node));
    expect(caller.links.capabilities(legacy.node)).not.toContain(PROVIDER_SETTINGS_CAPABILITY);

    const local = (await caller.gateway.core.overview()).projects.find((p) => p.kind === "scratch")!;
    const target = (await legacy.gateway.core.overview()).projects.find((p) => p.kind === "scratch")!;

    const source = (
      await caller.gateway.api.createThread({
        projectId: local.id,
        workspaceId: local.workspaces.find((w) => w.workerId === caller.gateway.workerId)!.id,
        provider: Provider.CODEX,
      })
    ).thread!;

    const workspace = target.workspaces.find((w) => w.workerId === legacy.gateway.workerId)!;

    const spawn = (provider: string) =>
      caller.gateway.worker.callTool({
        threadId: source.id,
        tool: "spawn_thread",
        args: {
          title: "Review",
          prompt: "Review the folder",
          provider,
          workspace_id: `${workspace.id}~${nodeRef(legacy.node)}`,
          notify: false,
        },
      });

    const unsupported = await spawn("acp/remote-reviewer");
    expect(unsupported.isError).toBe(true);
    expect(unsupported.content).toContain("needs an update to run configured ACP agents");

    await createInstance(legacy, {
      harness: Provider.CODEX,
      id: "old-review",
      label: "Review",
      kind: ProviderProfileKind.NATIVE,
    });
    const ambiguous = await spawn("old-review");
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content).toContain("Use the full provider/instance ID");

    expect(
      await failure(
        caller.gateway.api.setThreadConnectorGrant({
          threadId: `${crypto.randomUUID()}~${nodeRef(legacy.node)}`,
          accountId: `${crypto.randomUUID()}~${nodeRef(legacy.node)}`,
          projectScope: true,
          granted: true,
          expectedRevision: 1n,
        }),
      ),
    ).toContain("needs an update for this action");

    const instance = { harness: Provider.CODEX, id: "native" };
    const remote = { ...instance, workerId: `${legacy.gateway.workerId}~${nodeRef(legacy.node)}` };

    const read = async () =>
      (await legacy.gateway.api.getInstanceWorker({ ...instance, workerId: legacy.gateway.workerId })).worker;

    const error = await failure(
      caller.gateway.api.setInstanceWorker({
        ...remote,
        enabled: false,
        overrides: { settingsText: 'model_verbosity = "low"' },
      }),
    );

    expect(error).toContain("[failed_precondition] Update the worker's home computer to edit its CLI settings.");
    expect((await read())?.enabled).toBe(true);
    expect(await audits(legacy, "computer.config.worker.received", legacy.gateway.workerId)).toHaveLength(0);

    await caller.gateway.api.setInstanceWorker({ ...remote, enabled: false });
    await caller.gateway.api.setInstanceWorker({
      ...remote,
      overrides: { binaryPath: "/opt/codex", settingsText: " \n" },
    });
    expect(await read()).toMatchObject({ enabled: false, overrides: { binaryPath: "/opt/codex" } });
    expect((await read())?.overrides?.settingsText).toBeUndefined();
  } finally {
    await Promise.all([caller.close(), home?.close()]);
  }
}, 60_000);

describe("worker records and remote worker settings across separate databases", () => {
  let a: ConfigComputer;
  let b: ConfigComputer;
  let worker = "";
  const q = () => `${b.gateway.workerId}~${nodeRef(b.node)}`;

  beforeAll(async () => {
    a = await configComputer("Laptop A");
    b = await configComputer("Laptop B");
    worker = b.gateway.workerId;
    await pairConfig(a, b);
    await wait(() => configAllowed(a.links, b.node) && configAllowed(b.links, a.node));
    await wait(async () => (await records(a)).some((r) => r.workerId === q()));
  }, 120_000);

  afterAll(async () => {
    await a?.close();
    await b?.close();
  }, 30_000);

  test("B's worker reaches A as a read-only copy; nobody but its home changes it", async () => {
    const copy = (await records(a)).find((r) => r.workerId === q())!;
    expect(copy).toMatchObject({ nodeId: b.node, computerName: "Laptop B", name: "laptop", readOnlyReason: "" });
    expect((await row(a, worker))?.home_node_id).toBe(b.node);
    // A's own worker is never a copy on A, and B keeps A's worker the same way.
    expect((await records(a)).some((r) => r.workerId.startsWith(a.gateway.workerId))).toBe(false);
    await wait(async () => (await records(b)).some((r) => r.workerId === `${a.gateway.workerId}~${nodeRef(a.node)}`));

    const forged = structuredClone((await row(a, worker))!);
    const name = forged.fields["name"]!;
    forged.fields["name"] = { value: "Forged", hlc: `${Date.now() + 60_000}.0.${a.node}`, prev: name.hlc };
    const update = create(computerLink.ConfigUpdateSchema, { items: [wireItem(forged)] });

    // A third computer's edit of B's worker is refused wherever it arrives; B ignores any copy of its own worker.
    expect(await failure(a.links.config!.receive(b.node, update, () => true))).toContain("Only a worker's home");
    await b.links.config!.receive(a.node, update, () => true);
    expect((await row(b, worker))!.fields["name"]!.value).toBe("laptop");

    const secret = create(computerLink.ConfigUpdateSchema, {
      items: [wireItem((await row(a, worker))!, new Map([[versionKey("worker", worker, "name", name.hlc), "plain"]]))],
    });

    expect(await failure(a.links.config!.receive(b.node, secret, () => true))).toContain("never carry secrets");
  }, 30_000);

  test("A edits B's worker at its home: only B's database changes, and both computers audit it", async () => {
    await a.gateway.api.renameWorker({ workerId: q(), name: "Studio" });
    const named = await b.store.query<{ name: string }>("SELECT name FROM workers WHERE id=$1", [worker]);
    expect(named[0]?.name).toBe("Studio");
    expect(await a.store.query("SELECT 1 FROM workers WHERE id=$1", [worker])).toHaveLength(0);

    const live = (await a.gateway.api.getOverview({})).workers.find((w) => w.id === q())!;
    await a.gateway.api.setWorkerCliUpdateSettings({
      workerId: q(),
      intervalMinutes: 60,
      expectedConfigVersion: live.configVersion,
    });
    await a.gateway.api.setEnvironmentTags({ workerId: q(), tags: ["gpu"], expectedRevision: 0n });
    await a.gateway.api.setInstanceWorker({ harness: Provider.CODEX, id: "native", workerId: q(), enabled: false });

    const config = await b.store.query<{ minutes: number }>(
      "SELECT (config->>'cliUpdateCheckMinutes') AS minutes FROM worker_configs WHERE worker_id=$1",
      [worker],
    );

    expect(config[0]?.minutes).toBe(60);
    expect(
      JSON.parse(
        (
          await b.store.query<{ manual_tags: string }>(
            "SELECT manual_tags FROM worker_environments WHERE worker_id=$1",
            [worker],
          )
        )[0]!.manual_tags,
      ),
    ).toEqual(["gpu"]);
    expect(
      await b.store.query(
        "SELECT 1 FROM provider_instance_workers WHERE worker_id=$1 AND harness='codex' AND NOT enabled",
        [worker],
      ),
    ).toHaveLength(1);

    await wait(async () => {
      const copy = (await records(a)).find((r) => r.workerId === q());

      return (
        copy?.name === "Studio" &&
        copy.cliUpdateCheckMinutes === 60 &&
        copy.manualTags.join() === "gpu" &&
        copy.instances.some((i) => i.harness === Provider.CODEX && i.id === "native" && i.enabled === false)
      );
    });

    const sent = await audits(a, "computer.config.worker.sent", worker);
    const received = await audits(b, "computer.config.worker.received", worker);
    const methods = ["RenameWorker", "SetWorkerCliUpdateSettings", "SetEnvironmentTags", "SetInstanceWorker"];
    expect(sent.map((r) => r.details.method).sort()).toEqual([...methods].sort());
    expect(received.map((r) => r.details.method).sort()).toEqual([...methods].sort());
    expect(sent.every((r) => r.details.node === b.node) && received.every((r) => r.details.node === a.node)).toBe(true);
  }, 45_000);

  test("ACP launch settings can only be read or changed at their home", async () => {
    const instance = { harness: Provider.ACP, id: "home-reviewer" };
    await b.gateway.api.saveProviderInstance({
      ...instance,
      label: "Home reviewer",
      kind: ProviderProfileKind.NATIVE,
      create: true,
      workerIds: [worker],
      runtime: { binaryPath: process.execPath, launchArgs: ["local-review"] },
    });
    const change = { ...instance, enabled: false, overrides: { launchArgs: ["other-review"], launchArgsSet: true } };
    const reason = "settings on its home computer";
    expect(await failure(a.gateway.api.getInstanceWorker({ ...instance, workerId: q() }))).toContain(reason);
    expect(await failure(a.gateway.api.setInstanceWorker({ ...change, workerId: q() }))).toContain(reason);
    expect(
      await failure(
        single(
          a.links.remote(
            b.node,
            ui.GatewayService.method.setInstanceWorker,
            create(ui.SetInstanceWorkerRequestSchema, { ...change, workerId: worker }),
            AbortSignal.timeout(5000),
          ),
        ),
      ),
    ).toContain(reason);
    expect(
      await failure(
        single(
          a.links.remote(
            b.node,
            ui.GatewayService.method.getInstanceWorker,
            create(ui.GetInstanceWorkerRequestSchema, { ...instance, workerId: worker }),
            AbortSignal.timeout(5000),
          ),
        ),
      ),
    ).toContain(reason);
    const local = await b.gateway.api.getInstanceWorker({ ...instance, workerId: worker });
    expect(local.worker?.enabled).toBe(true);
    expect(local.inheritedRuntime?.launchArgs).toEqual(["local-review"]);
  });

  test("linked overviews publish ACP picker status while the executable, arguments and environment stay at home", async () => {
    const { workerId, credential } = await b.gateway.addWorker("ACP overview host");
    await b.gateway.connect(workerId, credential, undefined, { hello: { capabilities: [ACP_THREADS_CAPABILITY] } });

    const definition = {
      harness: Provider.ACP,
      id: "linked-picker",
      label: "Local reviewer",
      kind: ProviderProfileKind.NATIVE,
      runtime: { binaryPath: process.execPath, launchArgs: ["home-default-argument"] },
    };

    const local = { harness: definition.harness, id: definition.id, workerId };

    const overrides = {
      binaryPath: "private-review-executable",
      launchArgsSet: true,
      launchArgs: ["private-review-argument", ""],
      env: [{ name: "REVIEW_LOCAL_SETTING", value: "private-review-value" }],
    };

    const check = (workers: ui.Worker[], label: string) => {
      const instance = workers
        .find((w) => w.id === workerId)
        ?.providerInstances.find((i) => i.harness === Provider.ACP && i.id === definition.id);

      expect(instance).toMatchObject({
        label,
        kind: ProviderProfileKind.NATIVE,
        enabled: true,
        status: { workerId, enabled: true, explicit: true },
      });
      expect(instance?.status?.overrides).toBeUndefined();
      const wire = json(workers);

      for (const field of [
        overrides.binaryPath,
        overrides.launchArgs[0]!,
        overrides.env[0]!.name,
        overrides.env[0]!.value,
        definition.runtime.launchArgs[0]!,
      ])
        expect(wire).not.toContain(field);
    };

    const updated = "Updated local reviewer";

    try {
      await b.gateway.api.saveProviderInstance({ ...definition, create: true, workerIds: [workerId] });
      await b.gateway.api.setInstanceWorker({ ...local, overrides });
      const own = await b.gateway.api.getInstanceWorker(local);
      expect(own.worker?.overrides).toMatchObject(overrides);
      expect(own.inheritedRuntime?.launchArgs).toEqual(definition.runtime.launchArgs);

      const overview = await single<ui.GetOverviewResponse>(
        a.links.remote(
          b.node,
          ui.GatewayService.method.getOverview,
          create(ui.GetOverviewRequestSchema),
          AbortSignal.timeout(5000),
        ),
      );

      check(overview.workers, definition.label);

      let snapshot = false;
      let delta = false;

      for await (const message of a.links.remote(
        b.node,
        ui.GatewayService.method.watchOverview,
        create(ui.WatchOverviewRequestSchema, { includeSnapshot: true }),
        AbortSignal.timeout(10000),
      )) {
        const { change } = linkedMessage(ui.OverviewUpdateSchema, message);

        if (change.case === "mobileSnapshot") {
          check(change.value.overview?.workers ?? [], definition.label);
          snapshot = true;
          await b.gateway.api.saveProviderInstance({ ...definition, label: updated });
        } else if (
          change.case === "worker" &&
          change.value.id === workerId &&
          change.value.providerInstances.some((i) => i.id === definition.id && i.label === updated)
        ) {
          check([change.value], updated);
          delta = true;
          break;
        }
      }

      expect([snapshot, delta]).toEqual([true, true]);
      expect((await b.gateway.api.getInstanceWorker(local)).worker?.overrides).toMatchObject(overrides);
    } finally {
      await b.gateway.api.archiveWorker({ workerId });
    }
  }, 30_000);

  test("a worker's own key stays at its home; A sees only that it is set", async () => {
    await createInstance(a, {
      harness: Provider.CODEX,
      id: "team",
      label: "Team endpoint",
      kind: ProviderProfileKind.CLIPROXYAPI,
      baseUrl: "http://127.0.0.1:8317",
    });
    await wait(async () => Boolean(await instanceOf(b, Provider.CODEX, "team")));
    await a.gateway.api.setInstanceWorker({
      harness: Provider.CODEX,
      id: "team",
      workerId: q(),
      enabled: true,
      overrides: { apiKey: KEY },
    });

    await wait(async () =>
      (await records(a))
        .find((r) => r.workerId === q())!
        .instances.some((i) => i.id === "team" && i.keySet && i.enabled === true),
    );

    const plain = async (c: ConfigComputer) =>
      (
        await c.store.query<{ ciphertext: Uint8Array }>("SELECT ciphertext FROM secrets WHERE owner_user_id=$1", [
          c.gateway.userId,
        ])
      ).map((s) => decryptSecret(c.gateway.secretsKey, s.ciphertext));

    const shared = async (c: ConfigComputer) =>
      (await c.store.query<{ ciphertext: Uint8Array }>("SELECT ciphertext FROM config_secrets")).map((s) =>
        decryptSecret(c.gateway.secretsKey, s.ciphertext),
      );

    expect(await plain(b)).toContain(KEY);
    expect(await plain(a)).not.toContain(KEY);
    // B saves the key as a proxy of that worker only; it is no shared record on either computer.
    expect([...(await shared(a)), ...(await shared(b))]).not.toContain(KEY);

    const everywhere = json([
      await a.store.query("SELECT * FROM config_items"),
      await a.store.query("SELECT * FROM config_history"),
      await a.store.query("SELECT details FROM audit_log"),
      await records(a),
    ]);

    expect(everywhere).not.toContain(KEY);
    expect(json(await b.store.query("SELECT * FROM config_items"))).not.toContain(KEY);
  }, 45_000);

  test("provider access lists naming workers of both computers reach each home", async () => {
    await a.gateway.api.setInstanceWorkers({
      harness: Provider.CODEX,
      id: "team",
      allWorkers: false,
      workerIds: [a.gateway.workerId],
    });

    const team = await b.store.query<{ enabled: number }>(
      "SELECT enabled FROM provider_instance_workers WHERE worker_id=$1 AND harness='codex' AND instance_id='team'",
      [worker],
    );

    expect(team[0]?.enabled).toBe(0);
  }, 45_000);

  test("ids of another computer, or of nobody's worker, are refused", async () => {
    // A's own worker under B's suffix: B has no such worker.
    expect(
      await failure(a.gateway.api.renameWorker({ workerId: `${a.gateway.workerId}~${nodeRef(b.node)}`, name: "X" })),
    ).toContain("isn't on this computer");
    expect(
      await failure(
        a.gateway.api.updateWorktreeSettings({ workerId: q(), projectId: crypto.randomUUID(), settings: {} }),
      ),
    ).toContain("same computer");

    // Directly over the link, as a computer that skips its own checks would send it.
    const call = (workerId: string) =>
      single(
        a.links.remote(
          b.node,
          methodNamed("RenameWorker")!,
          create(ui.RenameWorkerRequestSchema, { workerId, name: "X" }),
          AbortSignal.timeout(5000),
        ),
      );

    expect(await failure(call(crypto.randomUUID()))).toContain("isn't on this computer");
    expect(await failure(call(""))).toContain("Choose a worker");
    expect((await b.store.query<{ name: string }>("SELECT name FROM workers WHERE id=$1", [worker]))[0]?.name).toBe(
      "Studio",
    );
  }, 30_000);

  test("a linked computer cannot start a sign-in that replaces another computer's CLI login", async () => {
    const request = { workerId: q(), harness: Provider.CODEX, id: "native" };
    // Through A's own API, the call never leaves A …
    expect(await failure(a.gateway.api.startProviderLogin(request))).not.toBe("");

    // … and B refuses it over the link too, also when the caller skips its own checks.
    const direct = await failure(
      single(
        a.links.remote(
          b.node,
          methodNamed("StartProviderLogin")!,
          create(ui.StartProviderLoginRequestSchema, { ...request, workerId: worker }),
          AbortSignal.timeout(5000),
        ),
      ),
    );

    expect(direct).toContain("does not share that action");
    expect(await failure(a.gateway.api.logoutProvider(request))).not.toBe("");
    expect(
      await failure(
        single(
          a.links.remote(
            b.node,
            methodNamed("LogoutProvider")!,
            create(ui.LogoutProviderRequestSchema, { ...request, workerId: worker }),
            AbortSignal.timeout(5000),
          ),
        ),
      ),
    ).toContain("does not share that action");
    expect(
      await failure(
        single(
          a.links.remote(
            b.node,
            methodNamed("CompleteProviderLogin")!,
            create(ui.CompleteProviderLoginRequestSchema, {
              ...request,
              workerId: worker,
              loginId: "fixture",
              code: "fixture-code",
            }),
            AbortSignal.timeout(5000),
          ),
        ),
      ),
    ).toContain("does not share that action");
  }, 30_000);

  test("records and edits are this owner's only", async () => {
    const other = crypto.randomUUID();
    const foreign = crypto.randomUUID();

    for (const c of [a, b])
      await c.store.query(
        "INSERT INTO users(id,email,display_name,role) VALUES ($1,'other-owner@localhost','Other owner','user')",
        [other],
      );

    await b.store.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES ($1,$2,'Theirs','x')", [
      foreign,
      other,
    ]);
    await a.store.query(
      "INSERT INTO config_items(owner_user_id,kind,global_id,home_node_id,fields,revision) VALUES ($1,'worker',$2,$3,$4,1)",
      [
        other,
        crypto.randomUUID(),
        b.node,
        JSON.stringify({ name: { value: "Not yours", hlc: `1.0.${b.node}`, prev: "" } }),
      ],
    );
    await b.links.config!.publishWorkers();

    expect(await b.store.query("SELECT 1 FROM config_items WHERE global_id=$1", [foreign])).toHaveLength(0);
    expect((await records(a)).map((r) => r.name)).toEqual(["Studio"]);
    expect(
      await failure(a.gateway.api.renameWorker({ workerId: `${foreign}~${nodeRef(b.node)}`, name: "X" })),
    ).toContain("isn't on this computer");
  }, 30_000);

  test("an unreachable home fails at once; nothing is applied when it returns", async () => {
    const before = await audits(a, "computer.config.worker.sent", worker);
    await b.links.close();
    await wait(() => !a.links.reachable().includes(b.node));
    const started = Date.now();
    const error = await failure(a.gateway.api.renameWorker({ workerId: q(), name: "Queued" }));
    expect(Date.now() - started).toBeLessThan(1500);
    expect(error).toMatch(/Laptop B/);

    // The last known values stay readable, with the same reason as the API.
    const copy = (await records(a)).find((r) => r.workerId === q())!;
    expect(copy.name).toBe("Studio");
    expect(copy.readOnlyReason).toMatch(/Laptop B/);
    expect(await audits(a, "computer.config.worker.sent", worker)).toEqual(before);

    await b.restart();
    await wait(() => configAllowed(a.links, b.node) && configAllowed(b.links, a.node));
    await wait(async () => (await records(a)).find((r) => r.workerId === q())?.readOnlyReason === "");
    await Bun.sleep(500);
    expect((await b.store.query<{ name: string }>("SELECT name FROM workers WHERE id=$1", [worker]))[0]?.name).toBe(
      "Studio",
    );
  }, 60_000);

  test("registry reads and installs require an authenticated owner, a private worker and current capability", async () => {
    const { workerId, credential } = await b.gateway.addWorker("Registry access");

    const other = await b.gateway.runtime.runPromise(
      GatewayStore.use((store) => store.ensureUser("registry@localhost", "Other")),
    );

    const owner = (id: string | null) =>
      b.store.query("UPDATE workers SET owner_user_id=$2 WHERE id=$1", [workerId, id]);

    const refuses = async (target: string, reason: string, api = b.gateway.api) => {
      const headers = { "canopy-linked-peer": a.node };

      const answers = await Promise.all([
        failure(api.listAcpRegistryAgents({ workerId: target }, { headers })),
        failure(api.installAcpRegistryAgent({ workerId: target, agentId: "opencode", version: "1.2.3" }, { headers })),
      ]);

      for (const answer of answers) expect(answer).toContain(reason);
    };

    try {
      await refuses(workerId, "[unavailable]");
      await refuses(b.gateway.workerId, "Update this worker");

      const online = await b.gateway.connect(workerId, credential, undefined, {
        hello: { capabilities: [ACP_THREADS_CAPABILITY] },
      });

      const anonymous = createClient(ui.GatewayService, createRouterTransport(uiRoutes(b.gateway.core)));
      await refuses(workerId, "paired device or web session", anonymous);
      await refuses(`${a.gateway.workerId}~${nodeRef(a.node)}`, "paired device or web session", anonymous);

      for (const inaccessible of [null, other]) {
        await owner(inaccessible);
        await refuses(workerId, "[not_found]");
      }

      expect(
        online.commands.filter((c) => c.case === "listAcpRegistryAgents" || c.case === "installAcpRegistryAgent"),
      ).toHaveLength(0);
    } finally {
      await owner(b.gateway.userId);
      await b.gateway.api.archiveWorker({ workerId });
    }
  }, 30_000);

  test("linked registry calls preserve the selected version and cancel an outstanding install when sharing stops", async () => {
    const agent = {
      id: "facefeed-cafe-4bed-ba11-ba12beef0101",
      name: "Example agent",
      version: "1.2.3",
      description: "An ACP agent",
    };

    const installed = {
      executablePath: "/tools/example agent",
      launchArgs: ["arg with spaces", ""],
      env: [{ name: "LANG", value: "en_US" }],
    };

    const commandIds: string[] = [];

    const machine = await b.gateway.connect(b.gateway.workerId, b.gateway.workerCredential, undefined, {
      hello: { capabilities: [ACP_THREADS_CAPABILITY] },
      onCommand: (c) => {
        if (c.kind.case === "listAcpRegistryAgents" || c.kind.case === "installAcpRegistryAgent")
          commandIds.push(c.commandId);
      },
    });

    machine.handlers.set("listAcpRegistryAgents", (_, reply) => reply(true, { acpRegistryAgents: [agent] }));
    machine.handlers.set("installAcpRegistryAgent", (_, reply) => reply(true, { installedAcpAgent: installed }));

    const { agents } = await a.gateway.api.listAcpRegistryAgents({ workerId: q(), query: "example" });
    expect(agents).toMatchObject([agent]);
    const selection = { workerId: q(), agentId: agents[0]!.id, version: agents[0]!.version };
    expect(await a.gateway.api.installAcpRegistryAgent(selection)).toMatchObject(installed);
    expect(
      machine.commands.filter((c) => c.case === "listAcpRegistryAgents" || c.case === "installAcpRegistryAgent"),
    ).toMatchObject([
      { case: "listAcpRegistryAgents", value: { query: "example" } },
      { case: "installAcpRegistryAgent", value: { agentId: agent.id, version: agent.version } },
    ]);

    let activeId = "";
    let finish: (() => void) | undefined;
    machine.handlers.set("installAcpRegistryAgent", (_, reply, id) => {
      activeId = id!;
      finish = () => reply(false, { errorMessage: "cancelled" });
    });
    machine.handlers.set("cancelAcpRegistryRequest", (request, reply) => {
      if ("commandId" in request && request.commandId === activeId) finish?.();
      reply(true);
    });
    const controller = new AbortController();

    const result = failure(
      a.gateway.api.installAcpRegistryAgent(selection, { signal: controller.signal, timeoutMs: 15_000 }),
    );

    try {
      await wait(() => Boolean(activeId), 5000);
      await a.sharing(b.node, false);
      expect(await result).toContain("Configuration sharing is off");
      await wait(
        () => machine.commands.some((c) => c.case === "cancelAcpRegistryRequest" && c.value.commandId === activeId),
        5000,
      );
      expect(commandIds).toHaveLength(3);
      expect(
        await b.store.query("SELECT id FROM worker_commands WHERE id IN (SELECT value FROM json_each($1))", [
          JSON.stringify(commandIds),
        ]),
      ).toHaveLength(0);
    } finally {
      controller.abort();
      await result;
      await a.sharing(b.node, true);
      await wait(() => configAllowed(a.links, b.node) && configAllowed(b.links, a.node));
    }
  }, 45_000);

  test("without Share configuration there are no worker records and no remote edits", async () => {
    await a.sharing(b.node, false);
    await wait(() => !configAllowed(a.links, b.node) && !configAllowed(b.links, a.node));
    await wait(async () => (await records(a)).length === 0);
    expect(await row(a, worker)).toBeUndefined();
    expect(await failure(a.gateway.api.renameWorker({ workerId: q(), name: "Off" }))).toContain(
      "Turn on Share configuration",
    );

    // B refuses the edit itself, also when the caller skips its own check.
    const direct = await failure(
      single(
        a.links.remote(
          b.node,
          methodNamed("RenameWorker")!,
          create(ui.RenameWorkerRequestSchema, { workerId: worker, name: "Off" }),
          AbortSignal.timeout(5000),
        ),
      ),
    );

    expect(direct).toContain("Configuration sharing is off");
    expect((await b.store.query<{ name: string }>("SELECT name FROM workers WHERE id=$1", [worker]))[0]?.name).toBe(
      "Studio",
    );
  }, 45_000);
});
