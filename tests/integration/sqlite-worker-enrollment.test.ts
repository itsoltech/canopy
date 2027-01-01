import { expect, test } from "bun:test";
import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { DeviceLogin, Provider, ProviderProfileKind, WorkerEnrollmentService } from "@canopy/contracts";
import { GatewayStore, InstanceStore } from "@canopy/gateway/store";
import { SqlClient } from "effect/sql";
import { eventually, failure } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

test("a pool enrollment delivers only its proxy grant on first connect, refresh and retirement", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const client = createClient(WorkerEnrollmentService, createGrpcTransport({ baseUrl: gw.grpcUrl }));
    const { api, runtime, userId } = gw;

    const save = (secret: string, id = "") =>
      api.saveProxy({
        id,
        name: "Pool endpoint",
        kind: "openai",
        baseUrl: "https://pool.example.test",
        secret,
      });

    const proxy = (await save("fixture-first")).proxy!;
    await api.saveProviderInstance({
      harness: Provider.CODEX,
      id: "agent",
      create: true,
      label: "Assigned",
      kind: ProviderProfileKind.CLIPROXYAPI,
      proxyId: proxy.id,
      allWorkers: false,
      env: [{ name: "PROFILE_VALUE", secret: true, value: "fixture-env" }],
      runtime: { homePath: "/personal", launchArgs: ["--local"] },
    });
    // The same id on another harness must not confer access, even when assigned to all future workers.
    await api.saveProviderInstance({
      harness: Provider.CLAUDE,
      id: "agent",
      create: true,
      label: "Personal",
      kind: ProviderProfileKind.NATIVE,
      allWorkers: true,
      env: [{ name: "OTHER_VALUE", secret: true, value: "fixture-other" }],
    });
    const invitation = await api.createWorkerEnrollment({ name: "Pool", tags: ["staff"] });
    const leaseId = Bun.randomUUIDv7();
    await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO worker_pool_leases
      (id,owner_user_id,pool_id,template_hash,enrollment_id,provider,profile_id,state,created_ms,updated_ms)
      VALUES (${leaseId},${userId},'build','fixture',${invitation.enrollment!.id},'codex','agent','creating',1,1)`,
      ),
    );

    const move = (state: string) =>
      runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`
      UPDATE worker_pool_leases SET state=${state} WHERE id=${leaseId}`,
        ),
      );

    const redeem = () =>
      client.enroll({ enrollmentToken: invitation.token, host: { hostname: "pool", os: "linux", arch: "x64" } });

    expect(await failure(redeem())).toContain("invalid, expired, revoked or already used");
    await move("enrolling");
    const { workerId, workerCredential } = await redeem();

    const worker = await gw.connect(workerId, workerCredential, "linux", {
      hello: { capabilities: ["agent_environment_v1", "agent_skills_v1", "agent_plugins_v1"] },
    });

    const overview = await eventually(
      async () => (await api.getOverview({})).workers.find((w) => w.id === workerId),
      (w) => !!w?.appliedVersion,
    );

    expect(overview?.providerInstances.map((i) => [i.harness, i.id, i.enabled, i.available])).toEqual([
      [Provider.CODEX, "agent", true, true],
    ]);
    expect((await api.getAgentEnvironment({})).workers.map((w) => w.workerId)).toEqual([gw.workerId]);
    expect(
      await runtime.runPromise(
        SqlClient.SqlClient.use((sql) => sql`SELECT worker_id FROM worker_environments WHERE worker_id=${workerId}`),
      ),
    ).toHaveLength(0);

    const history = await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ config: string }>`
      SELECT config FROM worker_config_history WHERE worker_id=${workerId} ORDER BY version`,
      ),
    );

    expect(history.at(-1)?.config).toContain("PROFILE_VALUE");
    expect(history.map((r) => r.config).join("")).not.toContain("OTHER_VALUE");

    const initial = worker.configs[0]!;
    expect(initial.codex?.deviceLogin).toBe(DeviceLogin.NONE);
    expect(initial.claude).toBeUndefined();
    expect(initial.profiles.filter((p) => !p.disabled)).toMatchObject([
      {
        id: "agent",
        providers: [Provider.CODEX],
        apiKey: "fixture-first",
        homePath: "",
        launchArgs: [],
        env: [{ name: "PROFILE_VALUE", value: "fixture-env" }],
      },
    ]);
    expect(initial.profiles.find((p) => p.id === "native")).toMatchObject({ disabled: true, apiKey: "", env: [] });

    await move("ready");
    await save("fixture-rotated", proxy.id);

    const refreshed = await eventually(
      async () => worker.configs.at(-1),
      (c) => !!c && c.version > initial.version,
    );

    expect(refreshed?.profiles.filter((p) => !p.disabled).map((p) => p.apiKey)).toEqual(["fixture-rotated"]);
    expect(worker.configs.flatMap((c) => c.profiles.flatMap((p) => p.env.map((v) => v.name)))).not.toContain(
      "OTHER_VALUE",
    );

    // Corrupt a cache entry with another same-owner reference under the approved profile id.
    await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE worker_configs
      SET version=version+1, config=json_set(config,'$.profiles[0].apiKey',
        json((SELECT env->0->'value' FROM provider_instances WHERE harness='claude' AND id='agent')),
        '$.importClaudeConfigDirs',json('["/personal"]')) WHERE worker_id=${workerId}`,
      ),
    );
    const config = () => runtime.runPromise(GatewayStore.use((s) => s.workerConfig(workerId)));
    expect(await config()).toMatchObject({
      importClaudeConfigDirs: [],
      profiles: [{ apiKey: "fixture-rotated" }, { disabled: true }],
    });
    const other = await runtime.runPromise(GatewayStore.use((s) => s.ensureUser("pool-other@example.test", "Other")));

    const setOwner = (owner: string) =>
      runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`
      UPDATE worker_enrollments SET owner_user_id=${owner} WHERE worker_id=${workerId}`,
        ),
      );

    await setOwner(other);
    expect((await config())?.profiles).toEqual([]);
    await setOwner(userId);
    expect((await config())?.profiles[0]?.id).toBe("agent");

    // A foreign secret must deny the complete profile, including its otherwise valid proxy key.
    const setEnvOwner = (owner: string) =>
      runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`
      UPDATE secrets SET owner_user_id=${owner} WHERE id=(
        SELECT env->0->'value'->>'secretRef' FROM provider_instances WHERE harness='codex' AND id='agent'
      )`,
        ),
      );

    await setEnvOwner(other);
    expect((await config())?.profiles).toEqual([]);
    await setEnvOwner(userId);
    expect((await config())?.profiles[0]?.id).toBe("agent");

    await move("deleted");
    expect((await config())?.profiles).toEqual([]);
    await runtime.runPromise(InstanceStore.use((s) => s.sync(userId)));
    expect(
      await runtime.runPromise(
        SqlClient.SqlClient.use((sql) => sql`SELECT secret_id FROM worker_config_secrets WHERE worker_id=${workerId}`),
      ),
    ).toHaveLength(0);
    expect((await config())?.profiles).toEqual([]);
  } finally {
    await gw.close();
  }
}, 30000);
