import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create, isMessage } from "@bufbuild/protobuf";
import {
  GitHeadsSchema,
  PermissionMode,
  Provider,
  ProviderProfileKind,
  ResearchEvaluationSchema,
  ui,
  WorkspaceCopyOperationSchema,
} from "@canopy/contracts";
import { WORKSPACE_COPY_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDir, tempDirs } from "@canopy/testing";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { archiveResearch, deleteResearch } from "../../apps/gateway/src/core/autoresearch-lifecycle.ts";
import { ensurePool } from "../../apps/gateway/src/core/autoresearch-pool.ts";
import { initialState, researchStep } from "../../apps/gateway/src/core/autoresearch-state.ts";
import { cleanResearchWorktrees } from "../../apps/gateway/src/core/autoresearch-worktrees.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { insertResearch, updateResearch } from "../../apps/gateway/src/store/autoresearch.ts";
import { poolActivity } from "../../apps/gateway/src/worker-pools/activity.ts";
import { PoolLifecycle } from "../../apps/gateway/src/worker-pools/lifecycle.ts";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import { WorkspaceCopies } from "../../apps/worker/src/workspace-copy/index.ts";
import {
  advance,
  config as createConfig,
  proposal,
  request,
  resetResearchGateway,
  run,
  scriptWorker,
  settingsFor,
  start,
  turn,
  worker as baseWorker,
} from "./support/autoresearch.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { startPoolGitServer } from "./support/pool-git-server.ts";
import { poolInfrastructure } from "./support/pool-infrastructure.ts";
import { commit, git, sqliteWorktreeFixture } from "./support/worktrees.ts";

const directory = tempDirs();
const capabilities = ["full_access", "autoresearch_v2"];

const worker = {
  hello: { capabilities: [...baseWorker.hello.capabilities, "autoresearch_v2", WORKSPACE_COPY_CAPABILITY] },
};

async function createPoolProfile(gw: ScriptedTestGateway, id: string, label: string, proxyName: string) {
  const { api } = gw;

  const { proxy } = await api.saveProxy({
    name: proxyName,
    kind: "openai",
    baseUrl: "https://pool.example.test",
    secret: "fixture",
  });

  await api.saveProviderInstance({
    harness: Provider.CODEX,
    id,
    create: true,
    label,
    kind: ProviderProfileKind.CLIPROXYAPI,
    proxyId: proxy!.id,
  });
}

async function configurePool(
  gw: ScriptedTestGateway,
  projectId: string,
  {
    poolId = "compute",
    name = "Compute",
    profileId = "pool",
    ttlMinutes = 30,
    hourlyUsd = 2,
    maxRunning = 2,
    idleMinutes = 15,
    createProfile = false,
  } = {},
) {
  if (createProfile) await createPoolProfile(gw, profileId, name, name);

  const { pools } = await gw.api.savePoolConfiguration({
    infrastructure: "docker",
    gatewayUrl: "https://gateway.example.test",
    pool: {
      id: poolId,
      name,
      driver: "docker",
      image: "canopy-build",
      cpus: 2,
      memoryMb: 4096,
      ttlMinutes,
      hourlyUsd,
      provider: "codex",
      profileId,
      projectIds: [projectId],
      policy: {
        poolId,
        enabled: true,
        maxRunning,
        monthlyUsd: 10,
        idleMinutes,
        retentionDays: 2,
        lifecycle: "ephemeral",
      },
    },
  });

  return pools.find((p) => p.id === poolId)!;
}

async function setup(
  gw: ScriptedTestGateway,
  copies: WorkspaceCopies,
  { createProfile = false, poolId = "compute" } = {},
) {
  const repo = directory("canopy-pool-source-");
  git(repo, "init", "-q", "-b", "main");
  const head = commit(repo, "evaluate.py", "print('fixture')");
  scriptWorker(gw);
  gw.worker.handlers.set("workspaceCopy", async (operation, reply) => {
    if (!isMessage(operation, WorkspaceCopyOperationSchema)) return reply(false);
    reply(true, { workspaceCopy: await copies.execute(operation) });
  });
  gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);
    const metricsJson = cmd.preflight ? "" : JSON.stringify({ latency: 78, recall: 98 });
    reply(true, { researchEvaluation: { revision: head, metricsJson } });
  });
  const { api, workerId } = gw;
  const projectId = (await api.createProject({ name: "Pool study" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: repo })).workspace!.id;
  await api.updateWorktreeSettings({
    projectId,
    workerId,
    settings: { location: "/trees", branchNaming: ui.BranchNaming.PREFIX },
  });
  const pool = await configurePool(gw, projectId, { createProfile, poolId });
  const plans = researchPlans(request(gw));

  const config = (count = 1, maxCostUsd = count) => ({
    ...settingsFor(projectId, workspaceId, "measure"),
    rounds: count,
    evaluator: "evaluate.py",
    shareCache: false,
    fleet: {
      workspaceIds: [],
      dataPaths: [],
      outputPaths: [],
      parallelism: count,
      pool: { poolId: pool.id, count, maxCostUsd },
    },
  });

  return { repo, head, pool, config, plans };
}

async function fixture(execute: (gw: ScriptedTestGateway, study: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const db = join(directory("canopy-pool-gateway-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(db, key, { worker });
  const copies = new WorkspaceCopies(directory("canopy-pool-data-"));

  try {
    await execute(gw, await setup(gw, copies, { createProfile: true }));
  } finally {
    await copies.close();
    await gw.close();
  }

  return () => openScriptedSqliteTestGateway(db, key, { worker: { ...worker, resumeJournal: true } }, gw);
}

async function waiting(gw: ScriptedTestGateway, study: Awaited<ReturnType<typeof setup>>, count = 1) {
  const reviewed = (await study.plans.validate(study.config(count))).config;
  const { id } = await start(gw, reviewed);
  expect((await gw.api.listWorkerPools({})).leases).toHaveLength(0);

  for (let i = 1; i <= count; i++) await (await turn(gw, id, i, "research")).finish(proposal(8 * i));
  const pending = await advance(gw, id, (s) => s.infrastructure?.nodes.some((n) => !!n.pool) ?? false);
  const pool = pending.infrastructure!.nodes.filter((n) => n.pool);
  expect(pool.map((n) => n.status)).toEqual(Array(count).fill("waiting"));

  return { id, leases: pool.map((n) => n.leaseId!) };
}

describe("autoresearch compute pools", () => {
  let gw: ScriptedTestGateway;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ worker });
    await createPoolProfile(gw, "pool", "Pool", "Compute");
    await createPoolProfile(gw, "agent", "Assigned", "Measurement endpoint");
  }, 30_000);
  afterEach(async () => {
    await resetResearchGateway(gw);
    await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DELETE FROM worker_pool_intervals`;
        yield* sql`DELETE FROM worker_pool_leases`;
      }),
    );
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("pool review prices all slots and refuses a changed budget, policy or source HEAD without ordering workers", async () => {
    const copies = new WorkspaceCopies(directory("canopy-pool-data-"));

    try {
      const { repo, plans, pool, config } = await setup(gw, copies, { poolId: "compute-review" });
      expect(await failure(plans.validate({ ...config(2), rounds: 1 }))).toMatch(/number of rounds/i);
      expect(await failure(plans.validate(config(2, 1.99)))).toMatch(/budget/i);
      const reviewed = (await plans.validate(config(2))).config;
      expect(reviewed.fleet?.pool).toMatchObject({ name: "Compute", estimatedUsd: 2 });
      const edited = { ...reviewed, fleet: { ...reviewed.fleet!, pool: { ...reviewed.fleet!.pool!, maxCostUsd: 5 } } };
      expect(await failure(start(gw, edited))).toMatch(/validate the setup/i);
      await gw.api.saveWorkerPoolPolicy({ ...pool.policy!, idleMinutes: 10 });
      expect(await failure(start(gw, reviewed))).toMatch(/validate the setup/i);
      const updated = (await plans.validate(config())).config;
      commit(repo);
      expect(await failure(start(gw, updated))).toMatch(/experiment commit/i);
      expect((await gw.api.listWorkerPools({})).leases).toEqual([]);
    } finally {
      await copies.close();
    }
  }, 15_000);

  test("a pool worker measures the reviewed commit under its own profile, then enters recovery on completion", async () => {
    const copies = new WorkspaceCopies(directory("canopy-pool-data-"));
    const infra = poolInfrastructure(gw, directory("canopy-compute-mount-"), capabilities);
    const pools = new WorkerPools(gw.core, [], () => infra.driver);

    try {
      const study = await setup(gw, copies, { poolId: "compute-measure" });
      const { id, leases } = await waiting(gw, study);
      const lease = leases[0]!;

      const row = await eventually(
        async () => {
          await pools.tick();

          return pools.store.get(lease);
        },
        (r) => r.state === "ready" || !!r.error,
        10_000,
      );

      expect(row).toMatchObject({ state: "ready", include_changes: 0 });
      expect(infra.created).toEqual([lease]);
      expect(git(infra.path, "rev-parse", "HEAD")).toBe(study.head);
      const workerId = row.worker_id!;
      expect(await poolActivity(gw.core, workerId)).toMatchObject({ busy: true, needsWake: false, hasThreads: false });
      const poolWorker = infra.workers.get(workerId)!;
      poolWorker.handlers.set("evaluateResearch", (cmd, reply) => {
        if (!isMessage(cmd, ResearchEvaluationSchema) || cmd.revision !== study.head) return reply(false);
        const metricsJson = cmd.preflight ? "" : JSON.stringify({ latency: 12, recall: 98 });
        reply(true, { researchEvaluation: { revision: study.head, metricsJson } });
      });
      const report = await turn(gw, id, 2, "report");
      await report.finish("Latency improved.");
      const result = await advance(gw, id, (s) => s.status === "completed");
      expect(result.trials[1]).toMatchObject({ workerId, metrics: { latency: 12 } });
      expect(poolWorker.started.size).toBe(0);

      // Another owner-selected run holds the same worker but has no right to cancel it.
      const additional = await study.plans.validate({
        ...study.config(),
        fleet: { workspaceIds: [row.workspace_id!], parallelism: 2, dataPaths: [], outputPaths: [] },
      });

      const second = await start(gw, additional.config);
      await gw.core.autoresearch.tick();
      expect((await pools.store.get(lease)).state).toBe("ready");
      await run(gw, second.id, "stop");
      await gw.core.autoresearch.tick();
      expect((await pools.store.get(lease)).state).toBe("recovering");
      expect((await run(gw, id)).infrastructure!.nodes.find((n) => n.pool)).toMatchObject({
        status: "released",
        completed: 1,
      });
    } finally {
      await pools.stop();
      await infra.copies.close();
      await copies.close();
    }
  }, 30_000);

  test("a run holds the assigned worker across the idle deadline and releases it after pause", async () => {
    const infra = poolInfrastructure(gw, directory("canopy-research-mount-"), baseWorker.hello.capabilities);
    let now = Date.now();

    const pools = new WorkerPools(
      gw.core,
      [],
      () => infra.driver,
      () => now,
    );

    let ssh: Awaited<ReturnType<typeof startPoolGitServer>> | undefined;

    try {
      const settings = await createConfig(gw, "measure");
      const { projectId } = settings;

      const pool = await configurePool(gw, projectId, {
        poolId: "research",
        name: "Research",
        profileId: "agent",
        ttlMinutes: 60,
        hourlyUsd: 1,
        maxRunning: 1,
        idleMinutes: 10,
      });

      const repo = directory("canopy-research-origin-");
      git(repo, "init", "-q", "-b", "main");
      const head = commit(repo, "evaluate.py", "print('fixture')");
      const key = await gw.api.poolGit({ projectId, action: "generate" });
      ssh = await startPoolGitServer(repo, key.publicKey);

      const checkout = await gw.api.poolGit({
        projectId,
        action: "save",
        revision: key.revision,
        branch: "main",
        url: ssh.url,
        fingerprint: ssh.fingerprint,
      });

      const lease = await pools.request(
        create(ui.RequestPoolWorkerRequestSchema, {
          projectId,
          sourceWorkspaceId: settings.workspaceId,
          poolId: pool.id,
          poolRevision: pool.revision,
          clientRequestId: crypto.randomUUID(),
          gitHead: head,
          revision: checkout.checkoutRevision,
        }),
      );

      const machine = await eventually(
        async () => {
          await pools.tick();

          return pools.store.get(lease.id);
        },
        (row) => row.state === "ready" || !!row.error,
        10_000,
      );

      expect(machine).toMatchObject({ state: "ready", error: "" });
      // Stop the scheduler and await each idle decision directly, with no background tick racing the assertions.
      await pools.stop();
      const { template } = await pools.catalog.resolve(pool.id);
      const lifecycle = new PoolLifecycle(gw.core, pools.store, template, infra.driver);
      const checkIdle = async () => lifecycle.step(await pools.store.get(lease.id), new AbortController().signal);
      const workerId = machine.worker_id!;

      const { id } = await start(gw, {
        ...settings,
        workspaceId: machine.workspace_id!,
        profileId: "agent",
        evaluator: "evaluate.py",
      });

      expect(await poolActivity(gw.core, workerId)).toMatchObject({ busy: true, needsWake: false, hasThreads: false });
      now += 11 * 60 * 1000;
      await checkIdle();
      expect((await pools.store.get(lease.id)).state).toBe("ready");
      expect((await run(gw, id, "pause")).status).toBe("paused");
      await checkIdle();
      expect((await pools.store.get(lease.id)).state).toBe("recovering");
      expect(await failure(run(gw, id, "resume"))).toMatch(/ready worker/i);
      await gw.core.autoresearch.tick();
      expect(infra.workers.get(workerId)!.commands.some((c) => c.case === "evaluateResearch")).toBe(false);
    } finally {
      await pools.stop();
      await ssh?.close();
      await infra.copies.close();
    }
  }, 30_000);
});

test("Stop between reservation and publishing the worker list leaves a durable cancellation after restart", async () => {
  let lease = "";

  const reopen = await fixture(async (gw, study) => {
    const reviewed = (await study.plans.validate(study.config())).config;
    const { id } = await start(gw, reviewed);
    await (await turn(gw, id, 1, "research")).finish(proposal(8));
    await advance(gw, id, (s) => s.phase === "measure");
    const { state } = await researchStep(gw.core, id);

    // Interrupt dispatch after it has committed the real lease but before it can save the node.
    const [node] = await ensurePool(gw.core, state);
    lease = node!.leaseId!;
    expect((await gw.core.workerPools.store.get(lease)).state).toBe("queued");
    const stopped = await run(gw, id, "stop");
    expect(stopped.infrastructure!.nodes.some((n) => n.pool)).toBe(false);
  });

  const gw = await reopen();

  try {
    await gw.core.autoresearch.tick();
    expect((await gw.core.workerPools.store.get(lease)).state).toBe("deleted");
  } finally {
    await gw.close();
  }
}, 20_000);

test("after a restart, Stop cancels only the experiment’s queued and in-flight reservations", async () => {
  let leaseIds: string[] = [];
  let runId = "";

  const reopen = await fixture(async (gw, study) => {
    const { id, leases } = await waiting(gw, study, 2);
    leaseIds = leases;
    runId = id;
    await gw.core.autoresearch.tick();
    expect((await gw.api.listWorkerPools({})).leases.map((l) => l.id).sort()).toEqual([...leases].sort());
    await run(gw, id, "pause");
  });

  const gw = await reopen();
  const infra = poolInfrastructure(gw, directory("canopy-paused-mount-"), capabilities);
  const started = Promise.withResolvers<string>();
  const created = Promise.withResolvers<string>();

  const pools = new WorkerPools(gw.core, [], () => ({
    ...infra.driver,
    create(id) {
      started.resolve(id);

      return created.promise;
    },
  }));

  try {
    await pools.tick();
    expect((await pools.store.active()).map((l) => l.state)).toEqual(["queued", "queued"]);
    await run(gw, runId, "resume");
    await gw.core.autoresearch.tick();

    const {
      leases,
      pools: [pool],
    } = await gw.api.listWorkerPools({});

    expect(leases.map((l) => l.id).sort()).toEqual([...leaseIds].sort());
    await pools.tick();
    const creating = await started.promise;
    expect(leaseIds).toContain(creating);
    const lease = leases.find((l) => l.id !== creating)!;

    const other = (
      await gw.api.requestPoolWorker({
        poolId: pool!.id,
        poolRevision: pool!.revision,
        clientRequestId: Bun.randomUUIDv7(),
        projectId: lease.projectId,
        sourceWorkspaceId: lease.sourceWorkspaceId,
        revision: lease.revision,
      })
    ).id;

    await run(gw, runId, "stop");
    await gw.core.autoresearch.tick();
    created.resolve("late-resource");
    await pools.stop();
    expect((await pools.store.get(creating)).state).toBe("deleting");
    expect((await pools.store.get(lease.id)).state).toBe("deleted");
    expect((await pools.store.get(other)).state).toBe("queued");
    expect((await run(gw, runId)).infrastructure!.nodes.filter((n) => n.pool).map((n) => n.status)).toEqual([
      "released",
      "released",
    ]);
  } finally {
    created.resolve("late-resource");
    await pools.stop();
    await infra.copies.close();
    await gw.close();
  }
}, 20_000);

describe("Autoresearch worktree lifecycle over the worker link", () => {
  const dir = realpathSync(tempDir("canopy-research-trees-"));
  let f: Awaited<ReturnType<typeof sqliteWorktreeFixture>>;
  beforeAll(async () => {
    f = await sqliteWorktreeFixture(dir, {
      capabilities: ["archived_branch_cleanup"],
    });
    // Drive maintenance explicitly, including the archive grace boundary.
    await f.gw.core.autoresearch.stop();
  }, 30_000);
  afterAll(async () => {
    await f?.close();
  });
  beforeEach(async () => {
    await f.settings({
      cleanupSettled: true,
      cleanupDeletedThreads: true,
      cleanupUnchanged: true,
      deleteLocalBranch: true,
    });
  });

  async function execution() {
    const { userId, core } = f.gw;
    const { actions } = core[coreState];
    const id = Bun.randomUUIDv7();
    const draft = settingsFor(f.project.id, f.workspace.id, "sources");
    const state = initialState(id, draft, { workerId: f.workerId, rootPath: f.repo, scratch: false }, "Worker", "", 0);

    const row = {
      id,
      projectId: f.project.id,
      status: "running",
      revision: 1,
      stateJson: JSON.stringify(state),
      cache: new Uint8Array(),
    };

    await actions.run(insertResearch(userId, row));

    const thread = await core.createThread(
      create(ui.CreateThreadRequestSchema, {
        clientRequestId: state.requestId,
        projectId: f.project.id,
        workspaceId: f.workspace.id,
        provider: Provider.CODEX,
        permissionMode: PermissionMode.ASK,
        workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
        baseRef: "main",
      }),
      undefined,
      false,
      { research: { runId: id, role: "researcher" } },
    );

    await f.settled(thread);
    rmSync(join(thread.cwd, "worker-started.txt"));
    const stateJson = JSON.stringify({ ...state, run: { ...state.run, threadId: thread.id, status: "completed" } });
    expect(await actions.run(updateResearch(userId, { ...row, stateJson, status: "completed" }))).toBe(true);

    return { id, thread, tree: thread.worktree! };
  }

  const sweep = () => cleanResearchWorktrees(f.gw.core, new AbortController().signal);

  const pastGrace = (id: string) =>
    f.sql(
      (sql) =>
        sql`UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now','-25 hours') WHERE id=${id} AND archived_at IS NOT NULL`,
    );

  const retry = async (id: string) => {
    await f.sql((sql) => sql`UPDATE autoresearch_worktrees SET next_attempt_at=0 WHERE worktree_id=${id}`);
    await sweep();
  };

  const modules = async (enabled: string[]) => {
    const { user } = await f.gw.api.getSettings({});
    await f.gw.api.updateUserSettings({ expectedVersion: user!.version, modules: { enabled } });
  };

  const draft = (id: string, thread: string) =>
    f.sql(
      (sql) => sql`INSERT INTO composer_drafts(
      id,owner_user_id,device_id,target_key,thread_id,payload,revision,mutation_id)
      VALUES (${id},${f.gw.userId},'web',${thread},${thread},X'',1,'writing')`,
    );

  test("archive grace and worker-specific policy gate removal, and the merged branch stays local", async () => {
    const { thread, tree } = await execution();
    // Ordinary cleanup can otherwise remove this idle checkout under the unchanged rule.
    await f.cleanup(false);
    expect(existsSync(thread.cwd)).toBe(true);
    await archiveResearch(f.gw.core, "");
    expect((await f.gw.api.getThread({ threadId: thread.id })).thread?.archivedAt).toBeDefined();
    await sweep();
    expect(existsSync(thread.cwd)).toBe(true);
    await pastGrace(thread.id);
    await f.settings({ cleanupSettled: false, cleanupUnchanged: false });
    await retry(tree.id);
    expect(existsSync(thread.cwd)).toBe(true);
    await f.settings({ cleanupSettled: true });
    await modules(["bots"]);

    try {
      await retry(tree.id);
      expect(existsSync(thread.cwd)).toBe(true);
    } finally {
      await modules(["threads", "bots"]);
    }

    await sweep();
    expect(existsSync(thread.cwd)).toBe(false);
    expect(git(f.repo, "rev-parse", tree.branch)).toBe(git(f.repo, "rev-parse", "main"));
    expect(
      await f.sql(
        (sql) => sql`SELECT id FROM worktrees WHERE id=${tree.id} AND removed_at IS NOT NULL
      AND branch_cleanup_source IS NULL`,
      ),
    ).toHaveLength(1);
  });

  test("deletion rolls back with its queue, then a lost acknowledgement replays the same command after unlink", async () => {
    const { id, thread, tree } = await execution();
    const { core } = f.gw;
    await expect(
      core[coreState].actions.transaction(async () => {
        await deleteResearch(core, id);
        throw new Error("rollback deletion");
      }),
    ).rejects.toThrow("rollback deletion");
    await sweep();
    expect(existsSync(thread.cwd)).toBe(true);
    expect(await f.sql((sql) => sql`SELECT id FROM autoresearch_runs WHERE id=${id}`)).toHaveLength(1);
    await deleteResearch(core, id);
    expect(await f.sql((sql) => sql`SELECT id FROM autoresearch_runs WHERE id=${id}`)).toHaveLength(0);
    const handle = f.host.handleCommand.bind(f.host);
    const ids: string[] = [];
    f.host.handleCommand = async (command) => {
      const result = await handle(command);

      if (command.kind.case === "removeWorktree" && command.kind.value.target?.id === tree.id) {
        ids.push(command.commandId);

        if (ids.length === 1) {
          f.disconnect();

          return;
        }
      }

      return result;
    };

    try {
      await sweep();
      expect(existsSync(thread.cwd)).toBe(false);
      expect(ids).toHaveLength(1);
      // A late dependency cannot release the reservation while its outcome is unknown.
      const draftId = Bun.randomUUIDv7();
      await draft(draftId, thread.id);
      await f.connect();
      await core.worktrees.cleanup.tick(f.workerId);
      expect(await f.sql((sql) => sql`SELECT removal_token FROM worktrees WHERE id=${tree.id}`)).toEqual([
        { removal_token: ids[0] },
      ]);
      await f.sql((sql) => sql`DELETE FROM composer_drafts WHERE id=${draftId}`);
      await core.worktrees.cleanup.tick(f.workerId);

      const audit = await f.sql(
        (sql) => sql`SELECT details->>'commandId' AS command FROM audit_log
        WHERE action='worktree.removed' AND target_id=${tree.id}`,
      );

      expect(audit).toEqual([{ command: ids[0] }]);
      expect(
        await f.sql((sql) => sql`SELECT worktree_id FROM autoresearch_worktrees WHERE worktree_id=${tree.id}`),
      ).toHaveLength(0);
      expect(git(f.repo, "branch", "--list", tree.branch)).toContain(tree.branch);
    } finally {
      f.host.handleCommand = handle;
    }
  });

  test("a manually switched branch stays even when its HEAD is still the base commit", async () => {
    const { id, thread, tree } = await execution();
    const branch = "manual-checkout";
    git(thread.cwd, "checkout", "-qb", branch);
    await f.gw.core.worktrees.saveGitHeads(
      f.workerId,
      create(GitHeadsSchema, { heads: [{ threadIds: [thread.id], cwd: thread.cwd, branch }] }),
    );
    expect((await f.entry(tree.id)).status).toMatchObject({ branch, unchanged: true });
    await deleteResearch(f.gw.core, id);
    await sweep();
    await f.cleanup(false);
    expect(git(thread.cwd, "branch", "--show-current")).toBe(branch);
  });

  test("local edits made after the scan survive both research and closed-thread cleanup, even after deleting the run", async () => {
    const { id, thread, tree } = await execution();
    await deleteResearch(f.gw.core, id);
    const path = join(thread.cwd, "notes.txt");
    const handle = f.host.handleCommand.bind(f.host);
    f.host.handleCommand = async (command) => {
      if (command.kind.case === "removeWorktree" && command.kind.value.target?.id === tree.id)
        writeFileSync(path, "preserve this edit");

      return handle(command);
    };

    try {
      await sweep();
    } finally {
      f.host.handleCommand = handle;
    }

    expect(readFileSync(path, "utf8")).toBe("preserve this edit");
    await f.cleanup(false);
    expect(readFileSync(path, "utf8")).toBe("preserve this edit");
    const local = commit(thread.cwd, "notes.txt");
    await retry(tree.id);
    expect(git(thread.cwd, "rev-parse", "HEAD")).toBe(local);
  });

  test("even an archived peer prevents automatic disposal of a clean shared worktree", async () => {
    const { tree, thread } = await execution();

    const peer = (
      await f.gw.api.createThread({
        projectId: f.project.id,
        workspaceId: f.workspace.id,
        provider: Provider.CODEX,
        workspaceMode: ui.WorkspaceMode.EXISTING_WORKTREE,
        worktreeId: tree.id,
      })
    ).thread!;

    await f.settled(peer);
    rmSync(join(peer.cwd, "worker-started.txt"));
    await f.gw.api.setThreadArchived({ threadId: peer.id, archived: true });
    await archiveResearch(f.gw.core, "");
    await pastGrace(peer.id);
    await pastGrace(thread.id);
    await sweep();
    await f.cleanup(false);
    expect(existsSync(thread.cwd)).toBe(true);
    expect((await f.entry(tree.id)).status?.unchanged).toBe(true);
  });

  test("a new draft while scanning revokes permission, including after the run is deleted", async () => {
    const { id, thread, tree } = await execution();
    await archiveResearch(f.gw.core, "");
    await pastGrace(thread.id);
    const handle = f.host.handleCommand.bind(f.host);
    const draftId = Bun.randomUUIDv7();
    f.host.handleCommand = async (command) => {
      const result = await handle(command);

      if (command.kind.case === "scanWorktrees" && command.kind.value.targets.some((target) => target.id === tree.id))
        await draft(draftId, thread.id);

      return result;
    };

    try {
      await sweep();
    } finally {
      f.host.handleCommand = handle;
    }

    expect(await f.sql((sql) => sql`SELECT id FROM composer_drafts WHERE id=${draftId}`)).toHaveLength(1);
    expect(existsSync(thread.cwd)).toBe(true);
    await deleteResearch(f.gw.core, id);
    await f.sql((sql) => sql`DELETE FROM composer_drafts WHERE id=${draftId}`);
    await f.cleanup(false);
    await sweep();
    expect(existsSync(thread.cwd)).toBe(true);
  });
});
