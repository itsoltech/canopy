import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { SqlClient } from "effect/sql";
import { tempDir } from "@canopy/testing";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { failure } from "./support/gateway.ts";
import { preparePoolWorkspace } from "../../apps/gateway/src/workspace-copy/pool.ts";
import { sqliteWorktreeFixture, git, commit } from "./support/worktrees.ts";
import { workspaceWorker } from "./support/workspace-worker.ts";

describe("pool snapshots across two real worker links", () => {
  const dir = tempDir("canopy-pool-snapshot-");
  const snapshots = join(dir, "data", "pool-snapshots");
  let f: Awaited<ReturnType<typeof sqliteWorktreeFixture>>;
  let target: Awaited<ReturnType<typeof workspaceWorker>>;
  let head = "";
  let privateBlob = "";
  let stagedBlob = "";
  beforeAll(async () => {
    f = await sqliteWorktreeFixture(dir);

    const { repo } = f;
    commit(repo, ".env", "historical credential");
    privateBlob = git(repo, "rev-parse", "HEAD:.env");
    git(repo, "rm", "-q", ".env");
    writeFileSync(join(repo, ".gitignore"), "ignored.txt\nforced.txt\n");
    writeFileSync(join(repo, "gone.txt"), "original");
    mkdirSync(join(repo, "keys"));
    writeFileSync(join(repo, "keys", "secret-matcher.ts"), "export type Session = { token: string }");
    writeFileSync(join(repo, ".env.example"), "API_KEY=\n");
    git(repo, "add", ".gitignore", "gone.txt", "keys", ".env.example");
    head = commit(repo, "README.md", "committed");
    git(repo, "config", "remote.origin.url", "https://example.invalid/private");
    writeFileSync(join(repo, ".git", "hooks", "post-checkout"), "private hook");
    writeFileSync(join(repo, "README.md"), "staged only");
    git(repo, "add", "README.md");
    stagedBlob = git(repo, "rev-parse", ":README.md");
    writeFileSync(join(repo, "README.md"), "modified");
    rmSync(join(repo, "gone.txt"));
    writeFileSync(join(repo, "ignored.txt"), "ignored");
    writeFileSync(join(repo, "forced.txt"), "ignored but staged");
    git(repo, "add", "-f", "forced.txt");
    writeFileSync(join(repo, ".env.local"), "local");
    writeFileSync(join(repo, "note.txt"), "ghp_" + "x".repeat(36));
    writeFileSync(join(repo, "new.txt"), "one");
  }, 30_000);
  afterAll(async () => {
    await target?.close();
    await f?.close();
  });

  function preview(includeChanges: boolean) {
    return f.gw.api.previewPoolWorkspace({ sourceWorkspaceId: f.workspace.id, includeChanges });
  }

  async function reservation(revision: string, includeChanges: boolean) {
    if (!target) target = await workspaceWorker(f.gw, join(dir, Bun.randomUUIDv7()));
    const id = Bun.randomUUIDv7();
    await f.gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO worker_pool_leases
      (id,owner_user_id,pool_id,template_hash,request_id,project_id,source_workspace_id,revision,include_changes,
       provider,profile_id,worker_id,state,created_ms,updated_ms)
      VALUES (${id},${f.gw.userId},'build','fixture',${Bun.randomUUIDv7()},${f.project.id},${f.workspace.id},
         ${revision},${includeChanges ? 1 : 0},'codex','agent',${target.workerId},'copying',1,1)`,
      ),
    );

    return {
      id,
      release: () =>
        f.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql`DELETE FROM worker_pool_leases WHERE id=${id}`)),
    };
  }

  async function copy(includeChanges: boolean, revision: string, projectId = f.project.id) {
    // The test worker runs on this host. Map the container mount to the fixture's private directory.
    const lease = await reservation(revision, includeChanges);
    const link = f.gw.core.link.connections.get(target.workerId)!;
    const send = link.sendCommand.bind(link);

    const mounted = spyOn(link, "sendCommand").mockImplementation((...args) => {
      const [kind] = args;

      if (kind.case === "workspaceCopy" && kind.value.action?.case === "prepare") {
        expect(kind.value.action.value.parentPath).toBe("/workspace");
        kind.value.action.value.parentPath = target.dir;
      }

      return send(...args);
    });

    try {
      return await preparePoolWorkspace(f.gw.core, {
        id: lease.id,
        workerId: target.workerId,
        sourceWorkspaceId: f.workspace.id,
        includeChanges,
        revision,
        projectId,
        signal: new AbortController().signal,
      });
    } finally {
      mounted.mockRestore();
      await lease.release();
    }
  }

  async function verify(includeChanges: boolean) {
    const plan = await preview(includeChanges);
    expect(plan).toMatchObject({ head, branch: "main", changedFiles: 3, untrackedFiles: 3 });

    if (includeChanges) expect(plan.excluded.sort()).toEqual([".env.local", "forced.txt", "note.txt"]);
    expect(readdirSync(snapshots)).toEqual([]);
    await target?.close();
    target = await workspaceWorker(f.gw, join(dir, Bun.randomUUIDv7()));
    const id = await copy(includeChanges, plan.revision);
    const project = (await f.gw.api.getOverview({})).projects.find((p) => p.id === f.project.id);
    const path = join(target.dir, "project");
    expect(project?.workspaces.find((w) => w.id === id)).toMatchObject({ workerId: target.workerId, rootPath: path });
    expect(git(path, "rev-parse", "HEAD")).toBe(plan.head);
    expect(git(path, "branch", "--show-current")).toBe("main");
    expect(git(path, "remote")).toBe("");
    expect(git(path, "rev-list", "--count", "HEAD")).toBe("1");
    const objects = git(path, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)").split("\n");

    const expectedObjects = [
      head,
      git(f.repo, "rev-parse", "HEAD^{tree}"),
      ...git(f.repo, "ls-tree", "-rt", "--format=%(objectname)", head).split("\n"),
    ];

    expect(objects.sort()).toEqual([...new Set(expectedObjects)].sort());
    expect(objects).not.toContain(privateBlob);
    expect(objects).not.toContain(stagedBlob);

    for (const name of [
      ".env",
      ".env.local",
      "note.txt",
      "ignored.txt",
      "forced.txt",
      ".git/hooks/post-checkout",
      ".git/logs/HEAD",
    ])
      expect(existsSync(join(path, name))).toBe(false);
    expect(readFileSync(join(path, "keys", "secret-matcher.ts"), "utf8")).toContain("token: string");
    expect(readFileSync(join(path, ".env.example"), "utf8")).toBe("API_KEY=\n");
    expect(readFileSync(join(path, "README.md"), "utf8")).toBe(includeChanges ? "modified" : "committed");
    expect(existsSync(join(path, "gone.txt"))).toBe(!includeChanges);

    if (includeChanges) expect(readFileSync(join(path, "new.txt"), "utf8")).toBe("one");
    else expect(git(path, "status", "--porcelain")).toBe("");
    expect(readdirSync(snapshots)).toEqual([]);
    await f.gw.api.removeWorkspace({ workspaceId: id });
    rmSync(path, { recursive: true });
  }

  test("clean HEAD excludes history, raw Git policy, staged and working bytes", () => verify(false), 30_000);
  test("opt-in includes safe edits, deletions and new files only", () => verify(true), 30_000);
  test("rechecks project, selection and bytes before sending a manifest", async () => {
    const { revision } = await preview(true);
    expect(await failure(copy(true, revision, Bun.randomUUIDv7()))).toContain("workspace not found");
    expect(await failure(copy(false, revision))).toContain("The project changed");
    writeFileSync(join(f.repo, "new.txt"), "two");

    try {
      expect(await failure(copy(true, revision))).toContain("The project changed");
      expect(readdirSync(snapshots)).toEqual([]);
      expect(existsSync(join(target.dir, "project"))).toBe(false);
    } finally {
      writeFileSync(join(f.repo, "new.txt"), "one");
    }
  }, 30_000);
  test("the clean preview binds the exact commit even if the tree stays the same", async () => {
    const { revision } = await preview(false);
    git(f.repo, "commit", "-qm", "new commit", "--allow-empty", "--only");

    try {
      expect(await failure(copy(false, revision))).toContain("The project changed");
    } finally {
      git(f.repo, "reset", "--soft", head);
    }
  });
  test("a regular workspace copy cannot replace the requested snapshot even using its lease id", async () => {
    const { revision } = await preview(false);
    const lease = await reservation(revision, false);

    try {
      const result = await failure(
        f.gw.api.workspaceCopyTarget({
          workerId: target.workerId,
          projectId: f.project.id,
          sourceRef: f.workspace.id,
          operation: {
            action: { case: "prepare", value: { token: lease.id, parentPath: target.dir, name: "injected" } },
          },
        }),
      );

      expect(result).toContain("can only receive the project snapshot");
    } finally {
      await lease.release();
    }
  });
  test("a symlink cannot smuggle an ignored file into the overlay", async () => {
    const link = join(f.repo, "shortcut");
    symlinkSync("ignored.txt", link);

    try {
      expect(await failure(preview(true))).toContain("unsupported changes");
    } finally {
      rmSync(link);
    }
  });
  test("a credential in commit metadata blocks export even with a safe tree", async () => {
    git(f.repo, "commit", "--only", "--allow-empty", "-qm", "ghp_" + "x".repeat(36));

    try {
      expect(await failure(preview(false))).toContain("may contain credentials");
    } finally {
      git(f.repo, "reset", "--soft", head);
    }
  });
  test("a tracked source filename does not excuse a credential in its content", async () => {
    const file = "keys/secret-matcher.ts";
    writeFileSync(join(f.repo, file), "ghp_" + "x".repeat(36));
    git(f.repo, "commit", "--only", "-qm", "update source", file);

    try {
      expect(await failure(preview(false))).toContain("may contain credentials");
    } finally {
      git(f.repo, "reset", "--soft", head);
      git(f.repo, "restore", "--source=HEAD", "--staged", "--worktree", file);
    }
  });
  test("a secret in the current commit blocks even a clean copy", async () => {
    commit(f.repo, ".env", "committed config");

    try {
      expect(await failure(preview(false))).toContain("may contain credentials");
      expect(readdirSync(snapshots)).toEqual([]);
    } finally {
      git(f.repo, "reset", "--soft", head);
      git(f.repo, "rm", "-f", ".env");
    }
  });
});
