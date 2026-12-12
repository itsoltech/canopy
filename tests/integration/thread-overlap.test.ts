import { expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Provider, ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { qualifyId } from "@canopy/domain/computers";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { linkedComputers } from "./support/computers.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { GatewayStore } from "@canopy/gateway/store";
import { eventually, failure } from "./support/gateway.ts";
import { commit, git, sqliteWorktreeFixture } from "./support/worktrees.ts";

test("thread overlap follows actual worktree heads and keeps shared status separate from agent edits", async () => {
  const f = await sqliteWorktreeFixture(tempDir("canopy-overlap-"), {
    capabilities: ["thread_overlap_v1", "thread_lifecycle_v1"],
  });

  try {
    commit(f.repo, ".gitignore", "ignored\n");
    commit(f.repo, "original", "before\n");
    const a = await f.tree();
    const b = await f.tree();
    const read = () => f.gw.api.getThreadOverlap({ threadId: a.id });
    commit(a.cwd, "committed", "ours");
    commit(b.cwd, "committed", "theirs");
    commit(b.cwd, "staged", "theirs");
    writeFileSync(join(a.cwd, "staged"), "ours");
    git(a.cwd, "add", "staged");
    git(a.cwd, "mv", "original", "renamed");
    writeFileSync(join(b.cwd, "original"), "theirs");
    writeFileSync(join(a.cwd, "ours only"), "");

    for (const cwd of [a.cwd, b.cwd]) {
      writeFileSync(join(cwd, "ignored"), "ignored");
      writeFileSync(join(cwd, "new file"), "new");
    }

    const before = git(a.cwd, "status", "--porcelain");
    expect(await read()).toMatchObject({
      incomplete: false,
      noCommonBase: false,
      matches: [
        {
          threadId: b.id,
          sharedDirectory: false,
          paths: ["committed", "new file", "original", "staged"],
          bothEdited: [],
        },
      ],
    });
    expect(git(a.cwd, "status", "--porcelain")).toBe(before);

    for (let i = 0; i < 31; i++) {
      for (const cwd of [a.cwd, b.cwd]) writeFileSync(join(cwd, `z-${i}`), "");
    }

    const limited = await read();
    expect(limited.matches[0]?.truncated).toBe(true);
    expect(limited.matches[0]?.paths).toHaveLength(30);
    git(a.cwd, "clean", "-f", "--", "z-*");
    git(b.cwd, "clean", "-fd");
    git(b.cwd, "restore", "original");
    git(b.cwd, "switch", "--detach", "main");
    expect((await read()).matches).toHaveLength(0);
    git(b.cwd, "switch", "--orphan", "unrelated");
    commit(b.cwd, "committed", "another root");
    expect(await read()).toMatchObject({ noCommonBase: true, matches: [] });

    const shared = (
      await f.gw.api.createThread({
        projectId: f.project.id,
        workspaceId: f.workspace.id,
        provider: Provider.CODEX,
        workspaceMode: ui.WorkspaceMode.EXISTING_WORKTREE,
        worktreeId: a.worktree!.id,
      })
    ).thread!;

    await f.settled(shared);
    rmSync(join(a.cwd, "worker-started.txt"));
    expect((await read()).matches).toMatchObject([
      {
        threadId: shared.id,
        sharedDirectory: true,
        paths: ["new file", "original", "ours only", "renamed", "staged"],
        bothEdited: [],
      },
    ]);
    await f.gw.api.setThreadArchived({ threadId: shared.id, archived: true });
    expect((await read()).matches).toHaveLength(0);
    f.disconnect();
    await eventually(
      () => f.gw.api.getOverview({}),
      (o) => !o.workers.find((w) => w.id === f.workerId)?.online,
    );
    expect(await failure(read())).toContain("Reconnect this computer");
  } finally {
    await f.close();
  }
}, 30_000);

test("the gateway excludes other owners and drops a peer archived while the worker is answering", async () => {
  const f = await sqliteWorktreeFixture(tempDir("canopy-overlap-access-"), { capabilities: ["thread_overlap_v1"] });

  try {
    const target = await f.tree();
    const peer = await f.tree();

    const other = await f.gw.runtime.runPromise(
      GatewayStore.use((store) => store.ensureUser("private@example.test", "Other")),
    );

    const privateId = Bun.randomUUIDv7();
    await f.sql(
      (
        sql,
      ) => sql`INSERT INTO threads (id,project_id,owner_user_id,kind,root_thread_id,depth,runtime,provider,worker_id,workspace_id,cwd,title,status)
      SELECT ${privateId}, project_id, ${other}, 'main', ${privateId}, 0, runtime, provider, worker_id, workspace_id, cwd, 'Private', 'idle'
      FROM threads WHERE id=${target.id}`,
    );
    const host = f.host.handleCommand.bind(f.host);
    const dispatched: string[] = [];
    let seen: (string | undefined)[] = [];

    f.host.handleCommand = async (command) => {
      const result = await host(command);

      if (command.kind.case === "checkThreadOverlap") {
        dispatched.push(...command.kind.value.peers.map((entry) => entry.threadId));
        seen = result?.threadOverlap?.matches?.map((match) => match.threadId) ?? [];
        await f.sql((sql) => sql`UPDATE threads SET archived_at=created_at,archived_by='user' WHERE id=${peer.id}`);
      }

      return result;
    };

    expect(await failure(f.gw.api.getThreadOverlap({ threadId: privateId }))).toContain("active project thread");
    writeFileSync(join(target.cwd, "both"), "");
    writeFileSync(join(peer.cwd, "both"), "");
    const snapshot = await f.gw.api.getThreadOverlap({ threadId: target.id });
    expect(dispatched).toEqual([peer.id]);
    expect(seen).toEqual([peer.id]);
    expect(snapshot).toMatchObject({ matches: [], incomplete: true });
  } finally {
    await f.close();
  }
}, 30_000);

test("only successful edits from both threads identify a shared file, until the worker disconnects", async () => {
  const f = await sqliteWorktreeFixture(tempDir("canopy-overlap-edits-"), {
    capabilities: ["thread_overlap_v1", "thread_lifecycle_v1", "git_heads"],
    codexFixture: new URL("./fixtures/instance-codex.ts", import.meta.url),
  });

  async function edit(threadId: string) {
    const { turn } = await f.gw.api.sendMessage({
      threadId,
      text: "Update notes.txt",
      clientRequestId: Bun.randomUUIDv7(),
    });

    const completed = await eventually(
      async () =>
        (await f.gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)))).find(
          (t) => t.id === turn?.id,
        ),
      (t) => t?.status === "completed" || t?.status === "failed",
    );

    expect(completed?.status).toBe("completed");
  }

  try {
    commit(f.repo, "notes.txt", "Original\n");

    const start = async () => {
      const { thread } = await f.gw.api.createThread({
        projectId: f.project.id,
        workspaceId: f.workspace.id,
        provider: Provider.CODEX,
        workspaceMode: ui.WorkspaceMode.CHECKOUT,
      });

      await f.settled(thread!);

      return thread!;
    };

    const a = await start();
    const b = await start();
    const read = async () => (await f.gw.api.getThreadOverlap({ threadId: a.id })).matches[0];
    expect(await read()).toMatchObject({ sharedDirectory: true, paths: [], bothEdited: [] });
    writeFileSync(join(a.cwd, "manual"), "");
    await edit(a.id);
    expect(await read()).toMatchObject({ paths: ["manual", "notes.txt"], bothEdited: [] });
    await edit(b.id);
    expect(await read()).toMatchObject({ paths: ["manual", "notes.txt"], bothEdited: [1] });

    for (let i = 0; i < 31; i++) writeFileSync(join(a.cwd, `additional-${i}`), "");
    const truncated = await read();
    expect(truncated?.truncated).toBe(true);
    expect(truncated?.bothEdited.map((index) => truncated.paths[index])).toEqual(["notes.txt"]);
    git(a.cwd, "clean", "-f", "--", "additional-*");
    f.disconnect();
    await eventually(
      () => f.gw.api.getOverview({}),
      (o) => !o.workers.find((w) => w.id === f.workerId)?.online,
    );
    await f.connect();
    expect(await read()).toMatchObject({ paths: ["manual", "notes.txt"], bothEdited: [] });
  } finally {
    await f.close();
  }
}, 30_000);

test("linked comparison qualifies both thread links and refuses an older home", async () => {
  const home = await sqliteWorktreeFixture(tempDir("canopy-overlap-home-"), {
    role: "desktop",
    capabilities: ["thread_overlap_v1"],
  });

  const caller = await startScriptedSqliteTestGateway({ role: "desktop" });

  function connect(gw: typeof caller) {
    const computer = linkedComputers({
      store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
      host: "127.0.0.1",
      serve: remoteServe(uiHandlers(gw.core), gw.core),
    });

    gw.core.computers = computer;
    gw.core.network = computer.options.network;

    return computer;
  }

  const local = connect(caller);
  const remote = connect(home.gw);

  try {
    await local.start();
    await remote.start();
    const invitation = await caller.api.createComputerPairing({});
    await home.gw.api.linkComputer({ address: local.addresses[0]!, code: invitation.code });
    const node = remote.hello().nodeId;
    expect(await eventually(async () => local.reachable().includes(node), Boolean)).toBe(true);
    const target = await home.tree();
    const peer = await home.tree();

    for (const tree of [target, peer]) writeFileSync(join(tree.cwd, "shared.txt"), "");
    const read = () => caller.api.getThreadOverlap({ threadId: qualifyId(target.id, node) });
    expect((await read()).matches).toMatchObject([{ threadId: qualifyId(peer.id, node), paths: ["shared.txt"] }]);
    remote.options.capabilities = remote.hello().capabilities.filter((value) => value !== "thread_overlap_v1");
    expect(await failure(read())).toContain("Update the home computer");
  } finally {
    await Promise.allSettled([local.close(), remote.close()]);
    await caller.close();
    await home.close();
  }
}, 30_000);
