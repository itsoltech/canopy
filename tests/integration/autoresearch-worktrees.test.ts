import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { GitHeadsSchema, PermissionMode, Provider, ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { archiveResearch, deleteResearch } from "../../apps/gateway/src/core/autoresearch-lifecycle.ts";
import { initialState } from "../../apps/gateway/src/core/autoresearch-state.ts";
import { cleanResearchWorktrees } from "../../apps/gateway/src/core/autoresearch-worktrees.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { insertResearch, updateResearch } from "../../apps/gateway/src/store/autoresearch.ts";
import { settingsFor } from "./support/autoresearch.ts";
import { commit, git, sqliteWorktreeFixture } from "./support/worktrees.ts";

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
    const config = settingsFor(f.project.id, f.workspace.id, "sources");
    const state = initialState(id, config, { workerId: f.workerId, rootPath: f.repo, scratch: false }, "Worker", "", 0);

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
