import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PermissionMode, Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { eventually } from "./support/gateway.ts";
import { commit, git, sqliteWorktreeFixture } from "./support/worktrees.ts";

describe("switch_worktree across projects on SQLite", () => {
  const dir = realpathSync(tempDir("canopy-project-switch-"));
  const repo = join(dir, "destination");
  const continuation = "REPORT_THREAD_CWD";
  let f: Awaited<ReturnType<typeof sqliteWorktreeFixture>>;
  let workspace: ui.Workspace;
  let head: string;

  beforeAll(async () => {
    f = await sqliteWorktreeFixture(dir, {
      capabilities: [THREAD_WORKTREE_SWITCH_CAPABILITY, "git_worktree_discovery", "git_heads"],
      codexFixture: new URL("./fixtures/instance-codex.ts", import.meta.url),
    });
    await f.gw.api.saveProviderInstance({
      harness: Provider.CODEX,
      id: "native",
      kind: ProviderProfileKind.NATIVE,
      env: [
        { name: "PROFILE_PROBE", value: "project-switch" },
        { name: "INSTANCE_TRACE", value: join(dir, "trace.jsonl") },
      ],
      workerIds: [f.workerId],
    });
    expect(
      await eventually(
        async () =>
          (await f.gw.api.getOverview({})).workers.some(
            (w) => w.id === f.workerId && w.configVersion === w.appliedVersion,
          ),
        Boolean,
      ),
    ).toBe(true);
    mkdirSync(repo);
    git(repo, "init", "-qb", "main");
    head = commit(repo, "README.md", "target\n");
    const { project } = await f.gw.api.createProject({ name: "Destination" });
    workspace = (await f.gw.api.createWorkspace({ projectId: project!.id, workerId: f.workerId, rootPath: repo }))
      .workspace!;
  }, 60_000);

  afterAll(async () => {
    await f?.close();
  });

  async function running() {
    const { thread } = await f.gw.api.createThread({
      projectId: f.project.id,
      workspaceId: f.workspace.id,
      provider: Provider.CODEX,
      permissionMode: PermissionMode.FULL_AUTO,
      workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
      baseRef: "main",
    });

    await f.settled(thread!);
    const threadId = thread!.id;
    const gate = Bun.randomUUIDv7();
    const turns = () => f.gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(threadId)));
    const current = async () => (await f.gw.api.getThread({ threadId })).thread!;
    const release = () => writeFileSync(join(dir, `release-${gate}`), "");

    const turnId = (
      await f.gw.api.sendMessage({
        threadId,
        text: `HOLD:${gate}`,
        permissionMode: PermissionMode.ASK,
        clientRequestId: gate,
      })
    ).turn!.id;

    try {
      expect(
        await eventually(turns, (rows) => rows.some((row) => row.id === turnId && row.status === "running")),
      ).toContainEqual(expect.objectContaining({ id: turnId, status: "running" }));
    } catch (error) {
      release();
      throw error;
    }

    return { threadId, turnId, source: thread!, turns, current, release };
  }

  test("the thread stays in the source until completion and a single continuation starts from the target HEAD", async () => {
    const { threadId, turnId, source, turns, current, release } = await running();
    const callId = Bun.randomUUIDv7();
    const args = { workspace_id: workspace.id, branch: "feature/correction", continuation };
    const call = () => f.callTool(threadId, args, callId, { turnId, toolName: "switch_worktree" });
    const dirty = join(source.cwd, "pending.txt");

    try {
      writeFileSync(dirty, "uncommitted");
      writeFileSync(join(source.cwd, "README.md"), "source edit\n");
      expect(await call()).toMatchObject({ isError: false });
      expect(await current()).toMatchObject({ projectId: f.project.id, workspaceId: f.workspace.id, cwd: source.cwd });
      expect(await turns()).toHaveLength(1);
    } finally {
      release();
    }

    const done = await eventually(
      turns,
      (rows) =>
        rows.some((r) => r.trigger === "agent_bus" && r.status === "completed") ||
        rows.some((r) => r.status === "failed"),
      10_000,
    );

    expect(done.map((r) => [r.trigger, r.status, r.error])).toEqual([
      ["user", "completed", null],
      ["agent_bus", "completed", null],
    ]);
    const placed = await current();
    expect(placed).toMatchObject({
      id: threadId,
      projectId: workspace.projectId,
      workspaceId: workspace.id,
      worktree: { branch: args.branch },
    });
    expect(git(placed.cwd, "rev-parse", "HEAD")).toBe(head);
    expect(git(placed.cwd, "status", "--porcelain")).toBe("");
    expect(readFileSync(dirty, "utf8")).toBe("uncommitted");
    expect(readFileSync(join(source.cwd, "README.md"), "utf8")).toBe("source edit\n");
    expect(readFileSync(join(placed.cwd, "README.md"), "utf8")).toBe("target\n");
    const { items } = await f.gw.runtime.runPromise(GatewayStore.use((s) => s.snapshot(threadId)));
    expect(
      items.find((i) => i.turnId === done[1]!.id && i.item?.content.case === "agentMessage")?.item?.content,
    ).toMatchObject({
      case: "agentMessage",
      value: { text: JSON.stringify({ cwd: placed.cwd, approval: "on-request", sandbox: "readOnly" }) },
    });
    expect(await call()).toMatchObject({ isError: false });
    expect(await turns()).toHaveLength(2);
  }, 30_000);

  test("the first owner message can select the other project's checkout through the Codex tool", async () => {
    const gate = Bun.randomUUIDv7();
    const args = { workspace_id: workspace.id, path: repo, continuation };

    const { thread } = await f.gw.api.createThread({
      projectId: f.project.id,
      workspaceId: f.workspace.id,
      provider: Provider.CODEX,
      permissionMode: PermissionMode.FULL_AUTO,
      workspaceMode: ui.WorkspaceMode.CHECKOUT,
      initialMessage: `HOLD:${gate}\nTOOL:switch_worktree ARGS:${JSON.stringify(args)}`,
    });

    const threadId = thread!.id;
    const turns = () => f.gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(threadId)));

    try {
      expect((await eventually(turns, (rows) => rows[0]?.status === "running"))[0]?.status).toBe("running");
    } finally {
      writeFileSync(join(dir, `release-${gate}`), "");
    }

    const done = await eventually(
      turns,
      (rows) => rows[1]?.status === "completed" || rows.some((r) => r.status === "failed"),
      10_000,
    );

    expect(done.map((r) => r.status)).toEqual(["completed", "completed"]);
    const placed = (await f.gw.api.getThread({ threadId })).thread!;
    expect(placed).toMatchObject({ projectId: workspace.projectId, workspaceId: workspace.id, cwd: repo });
    expect(placed.worktree).toBeUndefined();
  }, 30_000);

  test("stopping the source turn cancels a prepared switch", async () => {
    const { threadId, turnId, source, turns, current, release } = await running();
    const args = { workspace_id: workspace.id, path: repo, continuation };

    try {
      expect(
        await f.callTool(threadId, args, Bun.randomUUIDv7(), { turnId, toolName: "switch_worktree" }),
      ).toMatchObject({ isError: false });
      await f.gw.api.interruptThread({ threadId });
      const ended = await eventually(turns, (rows) => rows[0]?.status === "interrupted");

      expect(ended.map((row) => row.status)).toEqual(["interrupted"]);
      expect(await current()).toMatchObject({ projectId: f.project.id, cwd: source.cwd });
    } finally {
      release();
    }
  }, 30_000);

  test("a destination removed after preparation cannot redirect or resume the task", async () => {
    const { threadId, turnId, source, turns, current, release } = await running();
    const stale = join(dir, "stale");
    git(dir, "clone", "-q", repo, stale);
    const { project } = await f.gw.api.createProject({ name: "Stale" });

    const { workspace: target } = await f.gw.api.createWorkspace({
      projectId: project!.id,
      workerId: f.workerId,
      rootPath: stale,
    });

    try {
      const switchTo = (path: string) =>
        f.callTool(threadId, { workspace_id: target!.id, path, continuation }, Bun.randomUUIDv7(), {
          turnId,
          toolName: "switch_worktree",
        });

      expect(await switchTo(f.repo)).toMatchObject({ isError: true });
      expect(await switchTo(stale)).toMatchObject({ isError: false });
      await f.gw.api.removeWorkspace({ workspaceId: target!.id });
    } finally {
      release();
    }

    const done = await eventually(turns, (rows) => rows[0]?.status !== "running");
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ status: "failed", error_code: "PROJECT_SWITCH_FAILED" });
    expect(await current()).toMatchObject({ projectId: f.project.id, cwd: source.cwd });
  }, 30_000);
});
