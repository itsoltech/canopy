import { describe, expect, test } from "bun:test";
import { PermissionMode, Provider, ProviderProfileKind } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { WorkerPools } from "../../apps/gateway/src/worker-pools/manager.ts";
import { poolInfrastructure } from "./support/pool-infrastructure.ts";
import { startPoolGitServer } from "./support/pool-git-server.ts";
import { commit, git } from "./support/worktrees.ts";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";

const directory = tempDirs();

describe("bot automation grants", () => {
  const { suite, add, read, send, settled } = botsSuite({ database: "sqlite" });

  async function setup(botId: string) {
    const { api, runtime, userId } = suite.gw;

    const { proxy } = await api.saveProxy({
      name: "Build endpoint",
      kind: "openai",
      baseUrl: "https://pool.example.test",
      secret: "fixture",
    });

    await api.saveProviderInstance({
      harness: Provider.CODEX,
      id: "build",
      create: true,
      label: "Build",
      kind: ProviderProfileKind.CLIPROXYAPI,
      proxyId: proxy!.id,
    });

    const saved = await api.savePoolConfiguration({
      pool: {
        id: "build",
        name: "Build pool",
        driver: "docker",
        image: "build",
        cpus: 2,
        memoryMb: 4096,
        ttlMinutes: 30,
        hourlyUsd: 1,
        provider: "codex",
        profileId: "build",
        allowAutomation: true,
        projectIds: [suite.projectId],
        policy: {
          poolId: "build",
          enabled: true,
          maxRunning: 1,
          monthlyUsd: 12,
          idleMinutes: 10,
          retentionDays: 2,
          lifecycle: "ephemeral",
          automation: {
            botApproval: "ask",
            botIds: [botId],
            source: "ssh",
            branches: ["main", "release"],
            maxTaskUsd: 2,
          },
        },
      },
      infrastructure: "docker",
      gatewayUrl: "https://gateway.example.test",
    });

    await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO bot_approval_rules
      (id,bot_id,owner_user_id,kind,label,source) VALUES(${Bun.randomUUIDv7()},${botId},${userId},'start_thread','Allowed in any project','approval_card')`,
      ),
    );

    return saved.pools[0]!.policy!;
  }

  async function checkForwarding(botId: string, args: Record<string, string>) {
    const { api } = suite.gw;

    const file = (await api.uploadAttachment({ botId, name: "report.md", data: new TextEncoder().encode("Report") }))
      .attachment!;

    suite.model = async (input) =>
      input.messages.at(-1)?.role === "tool"
        ? reply("Done")
        : tool("start_thread", { ...args, attachment_ids: [file.id] });
    await api.sendBotMessage({
      botId,
      text: "Build with the report",
      attachmentIds: [file.id],
      clientRequestId: Bun.randomUUIDv7(),
    });

    const snapshot = await eventually(
      () => read(botId),
      (s) => s.approvals.some((a) => a.status === "pending") || !s.working,
    );

    const card = snapshot.approvals.find((a) => a.status === "pending")!;
    expect(card.fields.some((field) => field.value.includes("report.md"))).toBe(true);
    await api.answerBotApproval({ approvalId: card.id, approve: false });
    await settled(botId);
  }

  test("an SSH pool can make Full access ask and run a fresh automatic request on the selected branch", async () => {
    const { api, runtime } = suite.gw;
    const ownerBot = await add("Build", { approvalPolicy: "full_access" });
    const other = await add("Other", { approvalPolicy: "always", threadPermission: "read_only" });
    const policy = await setup(ownerBot.id);
    const projectId = suite.projectId;

    const args = {
      project_id: suite.projectId,
      workspace_id: suite.workspaceId,
      pool_id: "build",
      provider: "codex",
      provider_instance: "build",
      prompt: "Build",
      title: "Release build",
    };

    const request = (name: string, extra: Record<string, string> = {}) => {
      suite.model = async (input) => {
        if (lastInput(input).startsWith("Thread ")) return reply("Done");
        const last = input.messages.at(-1)!;

        return last.role === "tool"
          ? reply(last.text)
          : tool(name, name === "start_thread" ? { ...args, ...extra } : {});
      };
    };

    const repo = directory("bot-pool-git-");
    git(repo, "init", "-q", "-b", "main");
    commit(repo);
    git(repo, "switch", "-qc", "release");
    const head = commit(repo);
    const key = await api.poolGit({ projectId, action: "generate" });
    const ssh = await startPoolGitServer(repo, key.publicKey);
    const infra = poolInfrastructure(suite.gw, directory("bot-pool-workspace-"));
    const pools = new WorkerPools(suite.current, [], () => infra.driver);

    try {
      await api.poolGit({
        projectId,
        action: "save",
        revision: key.revision,
        branch: "main",
        url: ssh.url,
        fingerprint: ssh.fingerprint,
      });
      const attempts = ssh.attempts;
      request("list_projects");
      await send(ownerBot.id, "Find pools");
      const catalog = (await settled(ownerBot.id)).messages.at(-1)!.text;
      expect(catalog).toContain('"bot_approval":"ask"');
      expect(catalog).toContain('"branches":["main","release"]');
      expect(catalog.includes(policy.automation!.grantId)).toBe(false);
      await send(other.id, "Find pools");
      expect((await settled(other.id)).messages.at(-1)!.text).not.toContain("worker_pools");

      request("start_thread", { git_branch: "release/*" });
      await send(ownerBot.id, "Build on an unavailable branch");
      expect((await settled(ownerBot.id)).messages.at(-1)!.text).toContain("Choose a git_branch");

      request("start_thread");
      await send(ownerBot.id, "Build on the saved branch");

      const snapshot = await eventually(
        () => read(ownerBot.id),
        (s) => s.approvals.some((a) => a.status === "pending") || !s.working,
      );

      const card = snapshot.approvals.find((a) => a.status === "pending")!;
      expect(card.ruleOptions).toHaveLength(0);
      expect(card.fields[0]?.value).toContain("SSH · main");
      expect(card.prompt).toContain("Task limit: $2");
      expect(card.prompt).toContain("Monthly pool limit: $12");

      await api.saveWorkerPoolPolicy({
        ...policy,
        automation: { ...policy.automation!, botApproval: "automatic", allBots: true, botIds: [] },
      });
      await api.answerBotApproval({ approvalId: card.id, approve: true });
      expect((await settled(ownerBot.id)).messages.at(-1)!.text).toContain("pool settings changed");
      await checkForwarding(other.id, args);
      expect(ssh.attempts).toBe(attempts);
      expect((await api.listWorkerPools({})).leases).toHaveLength(0);

      request("start_thread", { git_branch: "release" });
      await send(other.id, "Build release");

      const result = await eventually(
        async () => {
          await pools.tick();

          return read(other.id);
        },
        (s) => !s.working || s.approvals.some((a) => a.status === "pending"),
        10_000,
      );

      expect(result.approvals.map((a) => a.status)).toEqual(["discarded"]);
      expect(result.working).toBe(false);
      const { leases } = await api.listWorkerPools({});
      expect(leases).toMatchObject([
        {
          automationKind: "bot",
          automationId: other.id,
          sourceWorkspaceId: suite.workspaceId,
          gitBranch: "release",
          gitHead: head,
          maxTaskUsd: 2,
          includeChanges: false,
        },
      ]);
      const [child] = (await api.listThreads({ projectId })).threads.filter((thread) => thread.title === args.title);
      expect(child?.workerId, result.messages.at(-1)?.text).toBe(leases[0]!.workerId);
      expect(child?.permissionMode).toBe(PermissionMode.READ_ONLY);
      expect(child?.workspaceId).toBe(leases[0]!.workspaceId);

      const turns = await eventually(
        () => runtime.runPromise(GatewayStore.use((store) => store.turnsOf(child!.id))),
        (rows) => rows[0]?.status === "completed",
      );

      expect(turns[0]?.status).toBe("completed");
    } finally {
      await suite.current.workerPools.stop();
      await pools.stop();
      await infra.copies.close();
      await ssh.close();
    }
  }, 20_000);
});
