import { expect, spyOn, test } from "bun:test";
import { isMessage } from "@bufbuild/protobuf";
import {
  InterruptTurnSchema,
  PermissionMode,
  Provider,
  ProviderProfileKind,
  TurnOutcome,
  type AgentToolResult,
} from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import { poolInfrastructure } from "./support/pool-infrastructure.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startPoolGitServer } from "./support/pool-git-server.ts";
import { commit, git } from "./support/worktrees.ts";

const directory = tempDirs();
const branch = "release/QA";
const task = { title: "Verify release", prompt: "Check the release.", notify: false };
const args = { ...task, pool_id: "build", git_branch: branch };

async function configure(gw: ScriptedTestGateway) {
  const { api, workerId } = gw;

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
  const projectId = (await api.createProject({ name: "Release project" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;

  const { pools } = await api.savePoolConfiguration({
    infrastructure: "docker",
    gatewayUrl: "https://gateway.example.test",
    pool: {
      id: "build",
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
        poolId: "build",
        enabled: true,
        maxRunning: 1,
        monthlyUsd: 10,
        idleMinutes: 10,
        retentionDays: 2,
        lifecycle: "suspend",
        automation: { source: "ssh", branches: [branch], allowAgents: true, botApproval: "off", maxTaskUsd: 2 },
      },
    },
  });

  const policy = pools[0]!.policy!;
  gw.worker.holdTurns = true;

  const { thread } = await api.createThread({
    projectId,
    workspaceId,
    provider: Provider.CODEX,
    permissionMode: PermissionMode.ASK,
    initialMessage: "Check the release in the build pool.",
  });

  const threadId = thread!.id;

  const turns = await eventually(
    () => gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId))),
    (rows) => rows[0]?.status === "running",
  );

  expect(turns[0]?.status).toBe("running");
  const source = { threadId, turnId: turns[0]!.id };

  return { source, policy, projectId, workspaceId };
}

// The gateway fixture leaves its sweep disabled. Only this fake driver services the durable queue.
async function drive(gw: ScriptedTestGateway, pools: WorkerPools, response: Promise<AgentToolResult>) {
  let reply: AgentToolResult | undefined;

  const done = response.then((value) => {
    reply = value;
  });

  try {
    const result = await eventually(
      async () => {
        if (!reply) await pools.tick();

        return reply;
      },
      Boolean,
      10_000,
    );

    if (!result) throw new Error("The agent did not receive a pool response.");

    return result;
  } finally {
    if (!reply) await gw.core.workerPools.stop();
    await done;
  }
}

async function fixture(gw: ScriptedTestGateway) {
  const { api } = gw;
  const project = await configure(gw);
  const { projectId } = project;
  const repo = directory("canopy-agent-ssh-");
  const infra = poolInfrastructure(gw, directory("canopy-pool-mount-"));
  const pools = new WorkerPools(gw.core, [], () => infra.driver);
  git(repo, "init", "-q", "-b", "main");
  commit(repo);
  git(repo, "switch", "-qc", branch);
  const tip = commit(repo);
  const key = await api.poolGit({ projectId, action: "generate" });
  const ssh = await startPoolGitServer(repo, key.publicKey);

  try {
    await api.poolGit({
      projectId,
      action: "save",
      revision: key.revision,
      branch: "main",
      url: ssh.url,
      fingerprint: ssh.fingerprint,
    });
  } catch (error) {
    await ssh.close();
    throw error;
  }

  return {
    ...project,
    tip,
    ssh,
    infra,
    start: (callId: string = Bun.randomUUIDv7()) =>
      drive(gw, pools, gw.worker.callTool({ ...project.source, tool: "start_thread", args, callId })),
    async close() {
      await pools.stop();
      await ssh.close();
      await infra.copies.close();
    },
  };
}

async function withPool(run: (gw: ScriptedTestGateway, pool: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const pool = await fixture(gw);

    try {
      await run(gw, pool);
    } finally {
      await pool.close();
    }
  } finally {
    await gw.close();
  }
}

test(
  "a pool task uses the assigned profile and SSH tip, cannot delegate recursively and stops on source archive",
  () =>
    withPool(async (gw, { policy, source, projectId, workspaceId, tip, infra, ssh, start }) => {
      const { api, worker } = gw;
      const discovery = await worker.callTool({ ...source, tool: "list_agents", args: {} });
      expect(discovery.isError).toBe(false);
      expect(JSON.parse(discovery.resultJson)).toMatchObject({
        worker_pools: [
          {
            pool_id: "build",
            source: "ssh",
            branches: [branch],
            provider_instance: "agent",
            max_task_usd: 2,
            monthly_usd: 10,
            bot_approval: "off",
          },
        ],
      });
      expect(discovery.resultJson).not.toContain(policy.automation!.grantId);
      const attempts = ssh.attempts;
      const invocation = { ...source, tool: "start_thread" };

      for (const invalid of [
        { ...task, git_branch: branch },
        { ...args, git_branch: branch.toLowerCase() },
        { ...task, pool_id: "build" },
        { ...args, permission_mode: "ask" },
        { ...args, base_ref: "main" },
        { ...args, provider: "codex/native" },
      ]) {
        const refused = await worker.callTool({ ...invocation, args: invalid });
        expect(refused.isError).toBe(true);
        expect(refused.content).toMatch(/git_branch|branch|pool_id/);
      }

      expect(ssh.attempts).toBe(attempts);
      expect((await api.listWorkerPools({})).leases).toHaveLength(0);

      const callId = Bun.randomUUIDv7();
      const request = { ...invocation, args, callId };
      const result = await start(callId);
      expect(result.isError, result.content).toBe(false);
      const [lease] = (await api.listWorkerPools({})).leases;
      expect(JSON.parse(result.resultJson)).toMatchObject({
        project_id: projectId,
        worker_id: lease!.workerId,
        workspace_id: lease!.workspaceId,
        provider: "codex/agent",
        permission_mode: "ask",
      });
      expect(await worker.callTool(request)).toEqual(result);
      expect((await api.listWorkerPools({})).leases).toMatchObject([
        {
          automationKind: "agent",
          automationId: source.threadId,
          sourceWorkspaceId: workspaceId,
          gitBranch: branch,
          gitHead: tip,
          maxTaskUsd: 2,
          includeChanges: false,
        },
      ]);

      const [child] = (await api.listThreads({ projectId })).threads.filter((row) => row.title === task.title);
      expect(child?.workerId).toBe(lease!.workerId);
      expect(child?.startedAutomatically).toBe(true);
      expect(child?.startedByThreadId).toBe(source.threadId);
      const target = infra.workers.get(lease!.workerId)!;

      const first = await eventually(
        () => gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(child!.id))),
        (rows) => rows[0]?.status === "completed",
      );

      expect(first[0]?.status).toBe("completed");
      target.holdTurns = true;

      const next = await api.sendMessage({
        threadId: child!.id,
        text: "Check again.",
        clientRequestId: Bun.randomUUIDv7(),
      });

      const nested = { threadId: child!.id, turnId: next.turn!.id };

      const running = await eventually(
        () => gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(child!.id, [nested.turnId]))),
        (rows) => rows[0]?.status === "running",
      );

      expect(running[0]?.status).toBe("running");
      const hidden = await target.callTool({ ...nested, tool: "list_agents", args: {} });
      expect(hidden.isError).toBe(false);
      expect(JSON.parse(hidden.resultJson)).not.toHaveProperty("worker_pools");
      const nestedStart = await target.callTool({ ...nested, tool: "start_thread", args });
      expect(nestedStart.content).toContain("private main thread");

      await api.saveWorkerPoolPolicy({
        ...policy,
        automation: { ...policy.automation!, source: "copy", branches: [] },
      });
      const wrongSource = await start();
      expect(wrongSource.isError).toBe(true);
      expect(wrongSource.content).toContain("only with an SSH pool");

      target.handlers.set("interruptTurn", (command, reply) => {
        if (!isMessage(command, InterruptTurnSchema)) throw new Error("Expected an interrupt command");
        reply(true);
        target.emit(command.threadId, command.turnId, {
          case: "turnFinished",
          value: { outcome: TurnOutcome.INTERRUPTED },
        });
      });
      await api.setThreadArchived({ threadId: source.threadId, archived: true });
      expect((await api.getThread({ threadId: nested.threadId })).thread).toMatchObject({
        status: "archived",
        archivedByThreadId: source.threadId,
      });

      const stopped = await eventually(
        () => gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(nested.threadId, [nested.turnId]))),
        (rows) => rows[0]?.status === "interrupted",
      );

      expect(stopped[0]?.status).toBe("interrupted");
      await api.setThreadArchived({ threadId: nested.threadId, archived: false });
      expect((await api.getThread({ threadId: source.threadId })).thread?.status).toBe("archived");
      expect((await api.getThread({ threadId: nested.threadId })).thread?.status).toBe("idle");
    }),
  20_000,
);

test(
  "permission loss during SSH preview prevents queueing and revocation after provisioning prevents creation",
  () =>
    withPool(async (gw, { policy, source, ssh, start, projectId }) => {
      const { api, worker } = gw;
      const { workerPools } = gw.core;
      const { threadId } = source;
      ssh.beforeNextUpload(async () => {
        await api.updateThread({ threadId, permissionMode: PermissionMode.READ_ONLY });
      });
      const denied = await start();
      expect(denied.isError).toBe(true);
      expect(denied.content).toContain("write access");
      expect((await api.listWorkerPools({})).leases).toHaveLength(0);

      await api.updateThread({ threadId, permissionMode: PermissionMode.ASK });
      const allocate = workerPools.allocateForTask.bind(workerPools);

      const revoke = spyOn(workerPools, "allocateForTask").mockImplementation(async (...params) => {
        const lease = await allocate(...params);
        await api.saveWorkerPoolPolicy({ ...policy, automation: { ...policy.automation!, allowAgents: false } });

        return lease;
      });

      try {
        const expired = await start();
        expect(expired.isError).toBe(true);
        expect(expired.content).toContain("Worker pool access changed");
        expect((await api.listThreads({ projectId })).threads.map((thread) => thread.id)).toEqual([threadId]);
      } finally {
        revoke.mockRestore();
      }

      const hidden = await worker.callTool({ ...source, tool: "list_agents", args: {} });
      expect(hidden.isError).toBe(false);
      expect(JSON.parse(hidden.resultJson)).not.toHaveProperty("worker_pools");
      expect((await start()).content).toContain("unavailable for automation");
    }),
  20_000,
);
