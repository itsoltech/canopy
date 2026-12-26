import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { isMessage } from "@bufbuild/protobuf";
import {
  Provider,
  ProviderProfileKind,
  ResearchEvaluationSchema,
  ui,
  WorkspaceCopyOperationSchema,
} from "@canopy/contracts";
import { WORKSPACE_COPY_CAPABILITY } from "@canopy/domain/release/protocol";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { tempDirs } from "@canopy/testing";
import { ensurePool } from "../../apps/gateway/src/core/autoresearch-pool.ts";
import { researchStep } from "../../apps/gateway/src/core/autoresearch-state.ts";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import { poolActivity } from "../../apps/gateway/src/worker-pools/activity.ts";
import { WorkspaceCopies } from "../../apps/worker/src/workspace-copy/index.ts";
import { advance, proposal, request, run, scriptWorker, settingsFor, start, turn } from "./support/autoresearch.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { poolInfrastructure } from "./support/pool-infrastructure.ts";
import { commit, git } from "./support/worktrees.ts";

const directory = tempDirs();
const capabilities = ["full_access", "autoresearch_v2"];
const worker = { hello: { capabilities: [...capabilities, "worktrees", WORKSPACE_COPY_CAPABILITY] } };

async function configure(gw: ScriptedTestGateway, projectId: string) {
  const { api } = gw;

  const { proxy } = await api.saveProxy({
    name: "Compute",
    kind: "openai",
    baseUrl: "https://pool.example.test",
    secret: "fixture",
  });

  await api.saveProviderInstance({
    harness: Provider.CODEX,
    id: "pool",
    create: true,
    label: "Pool",
    kind: ProviderProfileKind.CLIPROXYAPI,
    proxyId: proxy!.id,
  });

  const { pools } = await api.savePoolConfiguration({
    infrastructure: "docker",
    gatewayUrl: "https://gateway.example.test",
    pool: {
      id: "compute",
      name: "Compute",
      driver: "docker",
      image: "canopy-build",
      cpus: 2,
      memoryMb: 4096,
      ttlMinutes: 30,
      hourlyUsd: 2,
      provider: "codex",
      profileId: "pool",
      projectIds: [projectId],
      policy: {
        poolId: "compute",
        enabled: true,
        maxRunning: 2,
        monthlyUsd: 10,
        idleMinutes: 15,
        retentionDays: 2,
        lifecycle: "ephemeral",
      },
    },
  });

  return pools[0]!;
}

async function setup(gw: ScriptedTestGateway, copies: WorkspaceCopies) {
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
  const pool = await configure(gw, projectId);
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
    await execute(gw, await setup(gw, copies));
  } finally {
    await copies.close();
    await gw.close();
  }

  return () => openScriptedSqliteTestGateway(db, key, { worker: { ...worker, resumeJournal: true } }, gw);
}

test("pool review prices all slots and refuses a changed budget, policy or source HEAD without ordering workers", async () => {
  await fixture(async (gw, { repo, plans, pool, config }) => {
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
  });
}, 15000);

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
}, 20000);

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
}, 20000);

test("a pool worker measures the reviewed commit under its own profile, then enters recovery on completion", async () => {
  await fixture(async (gw, study) => {
    const { id, leases } = await waiting(gw, study);
    const lease = leases[0]!;
    const infra = poolInfrastructure(gw, directory("canopy-compute-mount-"), capabilities);
    const pools = new WorkerPools(gw.core, [], () => infra.driver);

    try {
      const row = await eventually(
        async () => {
          await pools.tick();

          return pools.store.get(lease);
        },
        (r) => r.state === "ready" || !!r.error,
        10000,
      );

      expect(row).toMatchObject({ state: "ready", include_changes: 0 });
      expect(infra.created).toEqual([lease]);
      expect(git(infra.path, "rev-parse", "HEAD")).toBe(study.head);
      const workerId = row.worker_id!;
      expect(await poolActivity(gw.core, workerId)).toMatchObject({ busy: true, needsWake: false, hasThreads: false });
      const worker = infra.workers.get(workerId)!;
      worker.handlers.set("evaluateResearch", (cmd, reply) => {
        if (!isMessage(cmd, ResearchEvaluationSchema) || cmd.revision !== study.head) return reply(false);
        const metricsJson = cmd.preflight ? "" : JSON.stringify({ latency: 12, recall: 98 });
        reply(true, { researchEvaluation: { revision: study.head, metricsJson } });
      });
      const report = await turn(gw, id, 2, "report");
      await report.finish("Latency improved.");
      const result = await advance(gw, id, (s) => s.status === "completed");
      expect(result.trials[1]).toMatchObject({ workerId, metrics: { latency: 12 } });
      expect(worker.started.size).toBe(0);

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
    }
  });
}, 30000);
