import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { PermissionMode, Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import {
  ACP_THREADS_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
  THREAD_PROVIDER_SWITCH_CAPABILITY,
  THREAD_WORKTREE_SWITCH_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { eventually } from "./support/gateway.ts";
import { git, sqliteWorktreeFixture } from "./support/worktrees.ts";

describe("ACP worktree sessions on SQLite", () => {
  const dir = realpathSync(tempDir("canopy-acp-worktrees-"));

  const agent = (name: string) =>
    resolve(import.meta.dir, "../../apps/worker/src/providers", name, "fixtures/agent.ts");

  const acpFixtures = { grok: agent("grok"), antigravity: agent("antigravity") };
  const id = "review-agent";
  const account = join(dir, "login-state");
  let f: Awaited<ReturnType<typeof sqliteWorktreeFixture>>;
  let workspace: ui.Workspace;

  beforeAll(async () => {
    f = await sqliteWorktreeFixture(dir, {
      acpFixtures,
      capabilities: [
        ACP_THREADS_CAPABILITY,
        ANTIGRAVITY_ACP_CAPABILITY,
        THREAD_WORKTREE_SWITCH_CAPABILITY,
        THREAD_PROVIDER_SWITCH_CAPABILITY,
        "git_worktree_discovery",
        "git_heads",
      ],
    });
    await Bun.write(account, "signed_in");
    await f.gw.api.saveProviderInstance({
      harness: Provider.ACP,
      id,
      label: "Reviewer",
      kind: ProviderProfileKind.NATIVE,
      create: true,
      workerIds: [f.workerId],
      env: [{ name: "TEST_AGY_ACCOUNT_STATE", value: account }],
      runtime: {
        binaryPath: process.execPath,
        launchArgs: [
          acpFixtures.antigravity,
          "acp",
          "--no-restore",
          "--process-per-session",
          "--gemini-dir",
          join(dir, "review"),
        ],
      },
    });

    const ready = await eventually(
      async () => (await f.gw.api.getOverview({})).workers.find((w) => w.id === f.workerId),
      (worker) =>
        [Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP].every((h) =>
          worker?.providerInstances.some((i) => i.harness === h && i.available),
        ),
      15000,
    );

    expect(ready?.providerInstances.filter((i) => i.available).map((i) => i.harness)).toEqual(
      expect.arrayContaining([Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP]),
    );
    const repo = join(dir, "other");
    git(dir, "clone", "-q", f.repo, repo);
    const { project } = await f.gw.api.createProject({ name: "Other" });
    workspace = (await f.gw.api.createWorkspace({ projectId: project!.id, workerId: f.workerId, rootPath: repo }))
      .workspace!;
  }, 40000);

  afterAll(async () => {
    await f?.close();
  });

  async function start(provider: Provider) {
    const { thread } = await f.gw.api.createThread({
      projectId: f.project.id,
      workspaceId: f.workspace.id,
      provider,
      providerProfileId: provider === Provider.ACP ? id : "native",
      model: provider === Provider.GROK ? "fake-grok" : "gemini-3.1-pro",
      permissionMode: PermissionMode.ASK,
      workspaceMode: ui.WorkspaceMode.CHECKOUT,
    });

    await f.settled(thread!);
    const threadId = thread!.id;
    const current = async () => (await f.gw.api.getThread({ threadId })).thread!;
    const original = await current();

    const send = (text: string, clientRequestId = Bun.randomUUIDv7()) =>
      f.gw.api.sendMessage({ threadId, text, clientRequestId });

    const turns = () => f.gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(threadId)));

    async function finished(count: number, failed = false) {
      const rows = await eventually(
        turns,
        (rows) => rows[count - 1]?.status === "completed" || rows[count - 1]?.status === "failed",
        10000,
      );

      expect(rows.map((r) => r.error || r.status)).toEqual(
        failed
          ? ["completed", expect.stringContaining("Authentication required"), "completed"]
          : Array(count).fill("completed"),
      );

      return rows[count - 1]!;
    }

    const report = async (count: number, history: boolean, failed = false) => {
      const row = await finished(count, failed);
      const placed = await current();
      const { items } = await f.gw.runtime.runPromise(GatewayStore.use((s) => s.snapshot(threadId)));
      expect(
        items.find((i) => i.turnId === row.id && i.item?.content.case === "agentMessage")?.item?.content,
      ).toMatchObject({
        case: "agentMessage",
        value: { text: JSON.stringify({ cwd: placed.cwd, history }) },
      });
      expect(placed.providerThreadId).toBeTruthy();
      expect(placed).toMatchObject({ id: threadId, provider, providerProfileId: original.providerProfileId });

      if (provider === Provider.ANTIGRAVITY && count === 2)
        expect(row).toMatchObject({ model: "gemini-4-carbon", effort: "high" });
      else expect(row.model).toBe(provider === Provider.GROK ? "fake-grok" : "gemini-3.1-pro");

      return placed;
    };

    return { original, send, report, finished, turns, current };
  }

  for (const provider of [Provider.ACP, Provider.GROK, Provider.ANTIGRAVITY]) {
    test(`${Provider[provider]} continues in a fresh session with the same profile and quoted history`, async () => {
      const { original, send, report } = await start(provider);
      const branch = `change-${provider}`;
      const args = { branch, workspace_id: workspace.id, continuation: "CHECK_WORKTREE" };
      const text = `source task 9381\nMOVE_WORKTREE ${JSON.stringify(args)}`;

      if (provider === Provider.ANTIGRAVITY)
        await f.gw.api.sendMessage({
          threadId: original.id,
          text,
          model: "gemini-4-carbon",
          effort: "high",
          clientRequestId: Bun.randomUUIDv7(),
        });
      else await send(text);
      const moved = await report(2, true);
      expect(moved).toMatchObject({ projectId: workspace.projectId, workspaceId: workspace.id, worktree: { branch } });
      expect(moved.providerThreadId).not.toBe(original.providerThreadId);
      await send("CHECK_WORKTREE");
      expect((await report(3, false)).providerThreadId).toBe(moved.providerThreadId);
    }, 30000);
  }

  test("a failed destination launch retries with history instead of reopening the source session", async () => {
    const { original, send, report, finished, turns, current } = await start(Provider.ACP);
    await send('source task 9381\nMOVE_WORKTREE {"branch":"needs-login"}');
    await finished(1);
    await Bun.write(account, "signed_out");

    try {
      await send("CHECK_WORKTREE");
      const failed = await eventually(turns, (rows) => rows[1]?.status === "failed");
      expect(failed[1]).toMatchObject({ status: "failed", error: expect.stringContaining("Authentication required") });
      expect(await current()).toMatchObject({
        providerThreadId: original.providerThreadId,
        worktree: { branch: "needs-login" },
      });
    } finally {
      await Bun.write(account, "signed_in");
    }

    await send("CHECK_WORKTREE");
    expect((await report(3, true, true)).providerThreadId).not.toBe(original.providerThreadId);
  }, 30000);

  test("a manual follow-up after restart opens the new worktree only once", async () => {
    const { original, send, report, finished } = await start(Provider.ACP);
    await send('source task 9381\nMOVE_WORKTREE {"branch":"local-change"}');
    await finished(1);
    await f.restart();
    const receipt = Bun.randomUUIDv7();
    const next = await send("CHECK_WORKTREE", receipt);
    const moved = await report(2, true);
    expect(moved).toMatchObject({ projectId: f.project.id, worktree: { branch: "local-change" } });
    expect(moved.providerThreadId).not.toBe(original.providerThreadId);
    expect((await send("CHECK_WORKTREE", receipt)).turn?.id).toBe(next.turn?.id);
    await send(`MOVE_WORKTREE ${JSON.stringify({ path: f.repo, continuation: "CHECK_WORKTREE" })}`);
    const back = await report(4, true);
    expect(back.cwd).toBe(f.repo);
    expect(back.providerThreadId).not.toBe(moved.providerThreadId);
  }, 30000);
});
