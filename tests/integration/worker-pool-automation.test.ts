import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { SqlClient } from "effect/sql";
import type { TaskActor } from "../../apps/gateway/src/worker-pools/automation.ts";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { startPoolGitServer } from "./support/pool-git-server.ts";
import { poolInfrastructure } from "./support/pool-infrastructure.ts";
import { commit, git } from "./support/worktrees.ts";

const directory = tempDirs();
const poolId = "build";
const branch = "release/one";
const bot = { kind: "bot", id: Bun.randomUUIDv7() } as const;
const other = { kind: "bot", id: Bun.randomUUIDv7() } as const;

async function configure(gw: ScriptedTestGateway) {
  const { api, workerId, userId } = gw;

  const { proxy } = await api.saveProxy({
    name: "Pool endpoint",
    kind: "openai",
    baseUrl: "https://pool.example.test",
    secret: "fixture",
  });

  await api.saveProviderInstance({
    harness: Provider.CODEX,
    id: "agent",
    create: true,
    label: "Assigned",
    kind: ProviderProfileKind.CLIPROXYAPI,
    proxyId: proxy!.id,
  });
  const projectId = (await api.createProject({ name: "Build project" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;

  await gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql`INSERT INTO bots(id, owner_user_id, client_request_id, configuration, provider, provider_instance)
        VALUES (${bot.id},${userId},'build','{"name":"Build"}','codex','native'),
               (${other.id},${userId},'review','{"name":"Review"}','codex','native')`,
    ),
  );

  const saved = await api.savePoolConfiguration({
    infrastructure: "docker",
    gatewayUrl: "https://gateway.example.test",
    pool: {
      id: poolId,
      name: "Build",
      driver: "docker",
      image: "canopy-build",
      cpus: 2,
      memoryMb: 4096,
      ttlMinutes: 60,
      hourlyUsd: 1,
      provider: "codex",
      profileId: "agent",
      projectIds: [projectId],
      allowAutomation: true,
      policy: {
        poolId,
        enabled: true,
        maxRunning: 1,
        idleMinutes: 30,
        retentionDays: 2,
        lifecycle: "suspend",
        automation: { source: "ssh", botApproval: "automatic", botIds: [bot.id], branches: [branch], maxTaskUsd: 1.25 },
      },
    },
  });

  const policy = saved.pools.find((pool) => pool.id === poolId)!.policy!;
  expect(policy.automation!.grantId).not.toBe("");

  async function edit(current: ui.WorkerPoolPolicy, update: Partial<ui.PoolAutomation>) {
    if (!current.automation) throw new Error("Missing automation settings");
    const changed = await api.saveWorkerPoolPolicy({ ...current, automation: { ...current.automation, ...update } });

    return changed.pools.find((pool) => pool.id === poolId)!.policy!;
  }

  return { projectId, workspaceId, policy, edit };
}

async function fixture(gw: ScriptedTestGateway) {
  const { projectId, workspaceId, policy, edit } = await configure(gw);
  const { thread } = await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX });
  const agent: TaskActor = { kind: "agent", id: thread!.id };
  expect(await gw.worker.createdThread(agent.id)).toBeDefined();
  gw.worker.link.close();

  const online = await eventually(
    async () => (await gw.api.getOverview({})).workers.find((w) => w.id === gw.workerId)?.online,
    (value) => value === false,
  );

  expect(online).toBe(false);
  const repo = directory("canopy-pool-origin-");
  git(repo, "init", "-q", "-b", "main");
  const main = commit(repo);
  git(repo, "switch", "-qc", branch);
  const head = commit(repo);
  const key = await gw.api.poolGit({ projectId, action: "generate" });
  const ssh = await startPoolGitServer(repo, key.publicKey);

  try {
    await gw.api.poolGit({
      projectId,
      action: "save",
      revision: key.revision,
      url: ssh.url,
      branch: "main",
      fingerprint: ssh.fingerprint,
    });
  } catch (error) {
    await ssh.close();
    throw error;
  }

  const { driver, created, path, copies } = poolInfrastructure(gw, directory("canopy-pool-mount-"));
  let now = Date.UTC(2026, 0, 31, 23, 45);

  const pools = new WorkerPools(
    gw.core,
    [],
    () => driver,
    () => now,
  );

  const controller = new AbortController();
  const pending: Promise<string>[] = [];

  function allocate(actor: TaskActor, callId: string = Bun.randomUUIDv7()) {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
    const task = pools.allocateForTask(poolId, projectId, workspaceId, signal, callId, actor);
    // Observe rejections while driving the scheduler and settle all waiters before closing SQLite.
    pending.push(failure(task));

    return task;
  }

  async function advance(callId: string, state: string) {
    const row = await eventually(
      async () => {
        await pools.tick();

        return pools.store.requested(callId);
      },
      (row) => row?.state === state || row?.state === "failed" || row?.state === "deleting",
      10_000,
    );

    expect(row).toMatchObject({ state, error: "" });
  }

  return {
    pools,
    agent,
    policy,
    created,
    path,
    ssh,
    repo,
    main,
    head,
    allocate,
    edit,
    advance,
    elapseQuarterHour() {
      now += 900_000;
    },
    async close() {
      controller.abort();
      await pools.stop();
      await Promise.all(pending);
      await copies.close();
      await ssh.close();
    },
  };
}

async function withPool(run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const f = await fixture(gw);

    try {
      await run(f);
    } finally {
      await f.close();
    }
  } finally {
    await gw.close();
  }
}

test("policy edits cannot drop an explicit grant, authorize wildcard branches or underfund automatic starts", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const { policy, edit } = await configure(gw);
    const { automation, ...legacy } = policy;

    expect(await failure(gw.api.saveWorkerPoolPolicy(legacy))).toContain("access changed");
    expect(await failure(edit(policy, { grantId: Bun.randomUUIDv7() }))).toContain("access changed");
    expect(await failure(edit(policy, { branches: ["release/*"] }))).toContain("branch name is invalid");
    expect(await failure(edit(policy, { maxTaskUsd: 0 }))).toContain("one full run");
    expect(await failure(edit(policy, { maxTaskUsd: 0.99 }))).toContain("one full run");

    const saved = await gw.api.saveWorkerPoolPolicy({ ...policy, idleMinutes: 45 });
    expect(saved.pools[0]!.policy!.automation).toEqual(automation);
  } finally {
    await gw.close();
  }
}, 15_000);

test("the gateway checks callers and branches before SSH and rechecks authorization before queueing", async () => {
  await withPool(async ({ pools, agent, allocate, ssh }) => {
    const attempts = ssh.attempts;
    expect((await pools.automationPools(bot)).map((pool) => pool.id)).toEqual([poolId]);

    for (const actor of [agent, other]) {
      expect(await pools.automationPools(actor)).toHaveLength(0);
      expect(await failure(allocate({ ...actor, branch }))).toContain("access changed");
    }

    expect(await failure(allocate(bot))).toContain("branch allowed by this pool");
    expect(await failure(allocate({ ...bot, branch: branch + "-old" }))).toContain("branch allowed by this pool");
    expect(ssh.attempts).toBe(attempts);

    const request = allocate({
      ...bot,
      branch,
      async recheck() {
        if (ssh.attempts > attempts) throw new Error("Approval withdrawn during Git lookup");
      },
    });

    expect(await failure(request)).toContain("Approval withdrawn during Git lookup");
    expect((await pools.list()).leases).toHaveLength(0);
  });
}, 20_000);

test("revoking and restoring an agent grant cannot revive a queued request for the saved SSH branch", async () => {
  await withPool(async ({ pools, policy, agent, main, allocate, edit, created, ssh }) => {
    const enabled = await edit(policy, { allowAgents: true, branches: ["main"] });
    const callId = Bun.randomUUIDv7();
    const result = failure(allocate(agent, callId));
    const queued = await eventually(() => pools.store.requested(callId), Boolean);
    expect(queued).toMatchObject({
      state: "queued",
      git_head: main,
      git_branch: "main",
      automation_kind: "agent",
      automation_id: agent.id,
    });
    const revoked = await edit(enabled, { allowAgents: false });
    const restored = await edit(revoked, { allowAgents: true });
    expect(restored.automation!.grantId).not.toBe(enabled.automation!.grantId);
    await pools.tick();
    expect((await pools.store.requested(callId))?.state).toBe("failed");
    expect(await result).toContain("access changed");
    const attempts = ssh.attempts;
    expect(await failure(allocate({ ...agent, expectedGrant: enabled.automation!.grantId }))).toContain(
      "access changed",
    );
    expect(ssh.attempts).toBe(attempts);
    expect(created).toHaveLength(0);
  });
}, 20_000);

test("offline SSH allocation binds retries to the bot and commit, and resumes share one lifetime cap across months", async () => {
  await withPool(
    async ({ pools, policy, head, allocate, edit, advance, elapseQuarterHour, repo, path, created, ssh }) => {
      await edit(policy, { botIds: [bot.id, other.id], branches: ["main", branch] });
      const callId = Bun.randomUUIDv7();
      const actor = { ...bot, branch };
      const request = allocate(actor, callId);
      await advance(callId, "ready");
      const lease = await request;
      expect(lease).toMatchObject({
        state: "ready",
        automationKind: "bot",
        automationId: bot.id,
        gitHead: head,
        gitBranch: branch,
        maxTaskUsd: 1.25,
      });
      expect(git(path, "rev-parse", "HEAD")).toBe(head);
      expect(git(path, "branch", "--show-current")).toBe(branch);
      expect(git(path, "remote", "get-url", "origin")).toBe(ssh.url);
      await pools.verifyTask(callId, lease.workerId, bot);
      expect(await failure(pools.verifyTask(callId, lease.workerId, other))).toContain("access changed");

      const attempts = ssh.attempts;
      commit(repo);
      expect((await allocate(actor, callId)).id).toBe(lease.id);
      expect(ssh.attempts).toBe(attempts);
      expect(await failure(allocate({ ...other, branch }, callId))).toContain("access changed");
      expect(await failure(allocate({ ...bot, branch: "main" }, callId))).toContain("access changed");
      expect(created).toEqual([lease.id]);
      expect((await pools.list()).leases).toHaveLength(1);

      // One quarter-hour before midnight leaves exactly enough for a full one-hour resume.
      elapseQuarterHour();
      await pools.manage(lease.id, "stop");
      await advance(callId, "stopped");
      await pools.manage(lease.id, "resume");
      await advance(callId, "ready");
      elapseQuarterHour();
      await pools.manage(lease.id, "stop");
      await advance(callId, "stopped");
      const snapshot = await pools.list();
      expect(snapshot.pools[0]!.spentUsd).toBeCloseTo(0.25);
      expect(snapshot.leases[0]!.costUsd).toBeCloseTo(0.5);
      expect(await failure(pools.manage(lease.id, "resume"))).toContain("task budget");
      expect((await pools.store.get(lease.id)).state).toBe("stopped");
    },
  );
}, 30_000);

test("a queued bot cannot create a machine after losing the originating turn", async () => {
  await withPool(async ({ pools, created, allocate }) => {
    const callId = Bun.randomUUIDv7();
    let allowed = true;

    const pending = failure(
      allocate(
        {
          ...bot,
          branch,
          async recheck() {
            if (!allowed) throw new Error("The originating turn ended.");
          },
        },
        callId,
      ),
    );

    const queued = await eventually(() => pools.store.requested(callId), Boolean);
    expect(queued?.state).toBe("queued");
    allowed = false;
    await pools.tick();
    expect((await pools.store.requested(callId))?.state).toBe("failed");
    expect(await pending).toContain("access changed");
    expect(created).toHaveLength(0);
  });
}, 20_000);

test("reopening a queue without the original bot call cannot launch an unattended machine", async () => {
  const file = join(directory("canopy-pool-restart-"), "gateway.sqlite");
  const key = randomBytes(32);
  const first = await openScriptedSqliteTestGateway(file, key, {});
  const callId = Bun.randomUUIDv7();

  try {
    const f = await fixture(first);

    try {
      const waiting = failure(f.allocate({ ...bot, branch }, callId));
      const queued = await eventually(() => f.pools.store.requested(callId), Boolean);
      expect(queued?.state).toBe("queued");
      await f.pools.stop();
      expect(await waiting).toContain("cancelled");
      expect((await f.pools.store.requested(callId))?.state).toBe("queued");
    } finally {
      await f.close();
    }
  } finally {
    await first.close();
  }

  const next = await openScriptedSqliteTestGateway(file, key, {}, first);
  const infra = poolInfrastructure(next, directory("canopy-restart-mount-"));
  const pools = new WorkerPools(next.core, [], () => infra.driver);

  try {
    await pools.tick();
    const row = await pools.store.requested(callId);
    expect(row?.state).toBe("failed");
    expect(row?.error).toContain("access changed");
    expect(infra.created).toHaveLength(0);
  } finally {
    await pools.stop();
    await infra.copies.close();
    await next.close();
  }
}, 30_000);
