import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Provider, ui } from "@canopy/contracts";
import {
  qualifyId,
  splitId,
  REMOTE_WORKTREES,
  REMOTE_BRANCH_SWITCH,
  REMOTE_GIT_STATUS,
  REMOTE_BRANCH_STASH,
  REMOTE_WORKSPACE_BRANCH_SWITCH,
} from "@canopy/domain/computers";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { tempDir } from "@canopy/testing";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import type { LinkedComputers } from "../../apps/gateway/src/computers/runtime.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually, failure, startTestGateway, watchUntil } from "./support/gateway.ts";
import { commit, git, worktreeFixture } from "./support/worktrees.ts";

describe("external worktrees on a linked computer", () => {
  const dir = tempDir("canopy-linked-worktrees-");
  let home: Awaited<ReturnType<typeof worktreeFixture>>;
  let caller: Awaited<ReturnType<typeof startTestGateway>>;
  let a: LinkedComputers;
  let b: LinkedComputers;
  const external = join(dir, "external");
  const q = (id: string) => qualifyId(id, b.hello().nodeId);

  beforeAll(async () => {
    const data = join(dir, "home");
    mkdirSync(data);
    home = await worktreeFixture(data, {
      role: "desktop",
      capabilities: [
        "git_worktree_discovery",
        "git_heads",
        "git_branch_switch_v1",
        "git_status_v1",
        "git_branch_stash_v1",
        "workspace_branch_switch_v1",
      ],
    });
    git(home.repo, "worktree", "add", "-qb", "external/linked", external);
    caller = await startTestGateway({ role: "desktop" });

    const connect = (gw: typeof caller) =>
      linkedComputers({
        store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
        host: "127.0.0.1",
        heartbeatMs: 100,
        serve: remoteServe(uiHandlers(gw.core), gw.core),
      });

    a = connect(caller);
    b = connect(home.gw);
    caller.core.computers = a;
    caller.core.network = a.options.network;
    home.gw.core.computers = b;
    home.gw.core.network = b.options.network;
    await a.start();
    await b.start();
    const invitation = await caller.api.createComputerPairing({});
    await home.gw.api.linkComputer({ address: a.addresses[0]!, code: invitation.code });
    await eventually(async () => a.reachable().includes(b.hello().nodeId), Boolean);
  }, 90_000);

  afterAll(async () => {
    await Promise.allSettled([a?.close(), b?.close()]);
    await caller?.close();
    await home?.close();
  }, 30_000);

  test("composer branch changes route to an unregistered worktree at home with explicit stash consent", async () => {
    const workspaceId = q(home.workspace.id);
    const tree = (await caller.api.listGitRefs({ workspaceId })).worktrees.find((tree) => tree.path === external)!;
    git(home.repo, "branch", "external/composer-choice");
    const request = { workspaceId, worktreeId: tree.id };
    expect((await caller.api.listWorkspaceBranches(request)).refs?.currentBranch).toBe("external/linked");
    writeFileSync(join(external, "composer-work.txt"), "linked local work\n");
    expect(
      await failure(caller.api.switchWorkspaceBranch({ ...request, branch: "external/composer-choice" })),
    ).toContain("uncommitted changes");

    const result = await caller.api.switchWorkspaceBranch({
      ...request,
      branch: "external/composer-choice",
      stashChanges: true,
    });

    expect(result.refs?.currentBranch).toBe("external/composer-choice");
    expect(result.detail).toBe("");
    expect(readFileSync(join(external, "composer-work.txt"), "utf8")).toBe("linked local work\n");
    expect(git(home.repo, "branch", "--show-current")).toBe("main");
    const stored = await home.sql((sql) => sql`SELECT id FROM worktrees WHERE id=${splitId(tree.id).id}`);
    expect(stored).toHaveLength(0);
    rmSync(join(external, "composer-work.txt"));
    await caller.api.switchWorkspaceBranch({ ...request, branch: "external/linked" });

    const previous = b.hello().capabilities;
    b.options.capabilities = previous.filter((capability) => capability !== REMOTE_WORKSPACE_BRANCH_SWITCH);
    expect(await failure(caller.api.listWorkspaceBranches(request))).toContain("Update the workspace's home computer");
    b.options.capabilities = previous.filter((capability) => capability !== REMOTE_BRANCH_STASH);
    expect(
      await failure(
        caller.api.switchWorkspaceBranch({ ...request, branch: "external/composer-choice", stashChanges: true }),
      ),
    ).toContain("Update the home computer to stash");
    b.options.capabilities = previous;
  });

  test("discovery, adoption and settings run at the checkout's home with qualified ids", async () => {
    const refs = await caller.api.listGitRefs({ workspaceId: q(home.workspace.id) });
    const tree = refs.worktrees.find((w) => w.path === external)!;
    expect(tree).toMatchObject({ external: true, workerId: q(home.workerId), branch: "external/linked" });
    expect(tree.id).toContain("~");

    const thread = (
      await caller.api.createThread({
        projectId: q(home.project.id),
        workspaceId: q(home.workspace.id),
        provider: Provider.CODEX,
        workspaceMode: ui.WorkspaceMode.EXISTING_WORKTREE,
        worktreeId: tree.id,
      })
    ).thread!;

    expect(thread.cwd).toBe(external);
    expect(thread.worktree?.external).toBe(true);
    const local = (await home.gw.api.getThread({ threadId: splitId(thread.id).id })).thread!;
    await home.settled(local);
    expect(readFileSync(join(external, "worker-started.txt"), "utf8")).toBe(external);
    const entries = (await caller.api.listWorktrees({ workerId: q(home.workerId) })).entries;
    expect(entries.find((entry) => entry.worktree?.id === tree.id)?.worktree?.external).toBe(true);
    expect(
      await eventually(
        async () => (await caller.api.listWorktrees({})).entries.some((entry) => entry.worktree?.id === tree.id),
        Boolean,
        15_000,
      ),
    ).toBe(true);
    expect(await failure(caller.api.removeWorktree({ worktreeId: tree.id }))).toContain("outside Canopy");
    const cleanup = await caller.api.cleanupWorktrees({ workerId: q(home.workerId), dryRun: false });
    expect(cleanup.entries.find((entry) => entry.worktree?.id === tree.id)).toMatchObject({
      removed: false,
      wouldRemove: false,
    });
  });

  test("branch selection runs at home and its HEAD and notice reach the viewer", async () => {
    const local = await home.tree();
    const id = q(local.id);
    git(home.repo, "branch", "feature/linked-choice");
    expect(
      (await caller.api.listThreadBranches({ threadId: id })).refs?.refs.some(
        (ref) => ref.name === "feature/linked-choice",
      ),
    ).toBe(true);

    const ready = Promise.withResolvers<void>();

    const updates = watchUntil(
      caller.api,
      id,
      (updates) =>
        updates.some(
          (u) =>
            u.change.case === "event" &&
            u.change.value.event?.body.case === "notice" &&
            u.change.value.event.body.value.code === "branch_switched",
        ),
      () => ready.resolve(),
    );

    await ready.promise;
    const result = await caller.api.switchThreadBranch({ threadId: id, branch: "feature/linked-choice" });
    expect(result.thread?.id).toBe(id);
    expect(result.thread?.worktree?.branch).toBe("feature/linked-choice");
    expect(git(local.cwd, "branch", "--show-current")).toBe("feature/linked-choice");
    expect((await updates).length).toBeGreaterThan(0);
    expect((await home.gw.api.getThread({ threadId: local.id })).thread?.worktree?.branch).toBe(
      "feature/linked-choice",
    );

    const previous = b.hello().capabilities;
    b.options.capabilities = previous.filter((capability) => capability !== REMOTE_BRANCH_SWITCH);
    expect(await failure(caller.api.switchThreadBranch({ threadId: id, branch: "main" }))).toContain(
      "Update the thread's home computer",
    );
    b.options.capabilities = previous;
  });

  test("git summary and origin pull run only at home and require the new capability", async () => {
    const local = await home.tree();
    const id = q(local.id);
    const branch = local.worktree!.branch;
    git(local.cwd, "push", "-qu", "origin", "HEAD");
    git(home.repo, "checkout", "-qb", `writer-${local.id}`, `origin/${branch}`);
    const next = commit(home.repo, "linked-pull", "remote\n");
    git(home.repo, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
    expect((await caller.api.getThreadGitStatus({ threadId: id })).status).toMatchObject({
      isRepo: true,
      branch,
      pullBranch: branch,
      files: 0,
    });
    const previous = b.hello().capabilities;
    b.options.capabilities = previous.filter((capability) => capability !== REMOTE_GIT_STATUS);
    expect(await failure(caller.api.getThreadGitStatus({ threadId: id }))).toContain(
      "Update the thread's home computer",
    );
    expect(await failure(caller.api.pullThreadOrigin({ threadId: id }))).toContain("Update the thread's home computer");
    expect(git(local.cwd, "rev-parse", "HEAD")).not.toBe(next);
    b.options.capabilities = previous;
    const result = await caller.api.pullThreadOrigin({ threadId: id });
    expect(result.status).toMatchObject({ files: 0, branch });
    expect(git(local.cwd, "rev-parse", "HEAD")).toBe(next);
    expect(readFileSync(join(local.cwd, "linked-pull"), "utf8")).toBe("remote\n");
  });

  test("a home without worktree support refuses placement even with stale caller capabilities", async () => {
    const tree = (await caller.api.listGitRefs({ workspaceId: q(home.workspace.id) })).worktrees.find(
      (w) => w.path === external,
    )!;

    b.options.capabilities = b.hello().capabilities.filter((capability) => capability !== REMOTE_WORKTREES);
    const before = (await home.gw.api.listThreads({})).threads.length;
    expect(
      await failure(
        caller.api.createThread({
          projectId: q(home.project.id),
          workspaceId: q(home.workspace.id),
          provider: Provider.CODEX,
          workspaceMode: ui.WorkspaceMode.EXISTING_WORKTREE,
          worktreeId: tree.id,
        }),
      ),
    ).toContain("not supported yet");
    expect((await home.gw.api.listThreads({})).threads).toHaveLength(before);
  });
});
