import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { create, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { CommandSchema, ui } from "@canopy/contracts";
import { COPY_FRAME_BYTES } from "@canopy/domain/workspace-copy";
import { tempDir } from "@canopy/testing";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { automatedCheckout } from "../../apps/gateway/src/worker-pools/project-git.ts";
import { preparePoolWorkspace } from "../../apps/gateway/src/workspace-copy/pool.ts";
import { eventually, failure } from "./support/gateway.ts";
import { startPoolGitServer } from "./support/pool-git-server.ts";
import { workspaceWorker } from "./support/workspace-worker.ts";
import { commit, git, sqliteWorktreeFixture } from "./support/worktrees.ts";

const emptyRemote = { url: "", branch: "", fingerprint: "", head: "", checkoutRevision: "" };
const emptySettings = { ...emptyRemote, publicKey: "", revision: "" };

type Target = Awaited<ReturnType<typeof workspaceWorker>>;

describe("project deploy keys and on-demand Git checkouts", () => {
  const dir = tempDir("canopy-pool-git-");
  let f: Awaited<ReturnType<typeof sqliteWorktreeFixture>>;

  beforeAll(async () => {
    f = await sqliteWorktreeFixture(dir);
    f.disconnect();

    const online = await eventually(
      async () => (await f.gw.api.getOverview({})).workers.find((w) => w.id === f.workerId)?.online,
      (online) => online === false,
    );

    expect(online).toBe(false);
  }, 30_000);

  afterAll(async () => {
    await f?.close();
  });

  async function settings(input: MessageInitShape<typeof ui.PoolGitRequestSchema>) {
    const response = await f.gw.api.poolGit(input);
    // Keep even generated key material out of assertion failures.
    expect(Buffer.from(toBinary(ui.PoolGitSettingsSchema, response)).includes("PRIVATE KEY")).toBe(false);

    return response;
  }

  test("deploy keys require an active project of this owner and stay encrypted in SQLite", async () => {
    const other = Bun.randomUUIDv7();
    await f.sql(
      (sql) => sql`INSERT INTO users (id,email,display_name,role)
      VALUES (${other},${other + "@example.test"},'Other','user')`,
    );
    await f.sql(
      (sql) => sql`INSERT INTO projects (id,owner_user_id,name,slug)
      VALUES (${other},${other},'Other project','other-project')`,
    );

    for (const action of ["get", "generate"])
      expect(await failure(settings({ projectId: other, action }))).toContain("Choose an active project");

    const projectId = (await f.gw.api.createProject({ name: "Deploy key" })).project!.id;
    expect(await settings({ projectId, action: "get" })).toMatchObject(emptySettings);
    const key = await settings({ projectId, action: "generate" });
    expect(key.publicKey).toStartWith("ssh-ed25519 ");
    expect(key.revision).not.toBe("");
    expect(await settings({ projectId, action: "generate" })).toEqual(key);

    const [stored] = await f.sql(
      (sql) => sql<{ bytes: number; plaintext: number }>`
      SELECT length(private_key) AS bytes, instr(private_key, CAST('PRIVATE KEY' AS BLOB)) AS plaintext
      FROM worker_pool_git WHERE owner_user_id=${f.gw.userId} AND project_id=${projectId}`,
    );

    expect(stored?.bytes).toBeGreaterThan(0);
    expect(stored?.plaintext).toBe(0);
  });

  test("probe and a wrong host pin send no authentication, and rotation revokes the saved destination", async () => {
    const projectId = (await f.gw.api.createProject({ name: "SSH trust" })).project!.id;
    const { publicKey, revision } = await settings({ projectId, action: "generate" });
    const ssh = await startPoolGitServer(f.origin, publicKey);
    const { url, fingerprint } = ssh;
    const save = { action: "save", projectId, revision, url, branch: "main", fingerprint };

    try {
      expect(await settings({ projectId, action: "probe", url })).toMatchObject({
        fingerprint,
        head: "",
        checkoutRevision: "",
      });
      expect(ssh.attempts).toBe(0);
      const wrong = "SHA256:" + "A".repeat(43);
      expect(await failure(settings({ ...save, fingerprint: wrong }))).toContain("SSH host key changed");
      expect(ssh.attempts).toBe(0);
      expect(await failure(settings({ ...save, branch: "missing" }))).toContain("find the branch");
      expect(await settings({ projectId, action: "get" })).toMatchObject({ ...emptyRemote, revision });

      const saved = await settings(save);
      expect(saved.head).toBe(git(f.origin, "rev-parse", "main"));
      expect(saved.revision).not.toBe(revision);
      expect(await settings({ projectId, action: "get" })).toMatchObject({
        url,
        fingerprint,
        branch: "main",
        revision: saved.revision,
        head: "",
        checkoutRevision: "",
      });
      expect(await failure(settings({ projectId, action: "delete", revision }))).toContain("Git settings changed");
      const rotated = await settings({ projectId, action: "rotate", revision: saved.revision });
      expect(rotated).toMatchObject(emptyRemote);
      expect(rotated.publicKey).toStartWith("ssh-ed25519 ");
      expect(rotated.publicKey).not.toBe(publicKey);
      expect(await failure(settings({ ...save, revision: rotated.revision }))).toContain("deploy key");
      expect(await settings({ projectId, action: "delete", revision: rotated.revision })).toMatchObject(emptySettings);
      expect(await settings({ projectId, action: "get" })).toMatchObject(emptySettings);
    } finally {
      await ssh.close();
    }
  }, 15_000);

  async function checkout(target: Target, gitHead: string, revision: string, gitBranch = "") {
    const id = Bun.randomUUIDv7();
    const projectId = f.project.id;
    const { workerId } = target;
    const sourceWorkspaceId = f.workspace.id;
    const link = f.gw.core.link.connections.get(workerId)!;
    const send = link.sendCommand.bind(link);

    const mounted = spyOn(link, "sendCommand").mockImplementation((...args) => {
      const [kind] = args;
      const bytes = toBinary(CommandSchema, create(CommandSchema, { kind }));
      expect(Buffer.from(bytes).includes("PRIVATE KEY")).toBe(false);

      if (kind.case === "workspaceCopy" && kind.value.action?.case === "prepare") {
        // Simulate the container mount without writing to the host's /workspace.
        expect(kind.value.action.value.parentPath).toBe("/workspace");
        expect(kind.value.action.value.name).toBe("project");
        kind.value.action.value.parentPath = target.dir;
      }

      return send(...args);
    });

    try {
      await f.sql(
        (sql) => sql`INSERT INTO worker_pool_leases
        (id,owner_user_id,pool_id,template_hash,request_id,project_id,source_workspace_id,revision,git_head,
         provider,profile_id,worker_id,state,created_ms,updated_ms,automation_kind,automation_id,automation_grant,git_branch)
        VALUES (${id},${f.gw.userId},'build','fixture',${Bun.randomUUIDv7()},${projectId},${sourceWorkspaceId},
          ${revision},${gitHead},'codex','agent',${workerId},'copying',1,1,
          ${gitBranch ? "agent" : ""},${gitBranch ? Bun.randomUUIDv7() : ""},${gitBranch ? Bun.randomUUIDv7() : ""},${gitBranch})`,
      );
      const { leases } = await f.gw.api.listWorkerPools({});
      expect(leases.find((l) => l.id === id)).toMatchObject({ gitHead, revision, includeChanges: false });

      return await preparePoolWorkspace(f.gw.core, {
        id,
        projectId,
        workerId,
        sourceWorkspaceId,
        gitHead,
        revision,
        includeChanges: false,
        signal: AbortSignal.timeout(15_000),
      });
    } finally {
      mounted.mockRestore();
      await f.sql((sql) => sql`DELETE FROM worker_pool_leases WHERE id=${id}`);
    }
  }

  test("automation binds the allowed branch to the project settings and remote commit, independently of manual previews", async () => {
    const { store } = f.gw.core.workerPools;
    const projectId = f.project.id;
    const branch = "release/pool";
    git(f.origin, "branch", branch, "main");
    const key = await settings({ projectId, action: "generate" });
    const ssh = await startPoolGitServer(f.origin, key.publicKey);
    const { url, fingerprint } = ssh;
    let target: Target | undefined;

    try {
      const saved = await settings({
        projectId,
        action: "save",
        revision: key.revision,
        url,
        branch: "main",
        fingerprint,
      });

      const attempts = ssh.attempts;
      expect(await failure(automatedCheckout(store, projectId, [branch], undefined))).toContain("allowed by this pool");
      expect(await failure(automatedCheckout(store, projectId, [branch], "Release/pool"))).toContain(
        "allowed by this pool",
      );
      expect(await failure(automatedCheckout(store, projectId, [branch], ""))).toContain("branch name is invalid");
      expect(await failure(automatedCheckout(store, projectId, ["release/*"], "release/*"))).toContain(
        "branch name is invalid",
      );
      expect(ssh.attempts).toBe(attempts);

      const defaultPreview = await automatedCheckout(store, projectId, ["main"], undefined);
      expect(defaultPreview).toMatchObject({ branch: "main", head: saved.head });
      const selected = await automatedCheckout(store, projectId, [branch], branch);
      expect(selected).toMatchObject({ branch, head: saved.head });
      target = await workspaceWorker(f.gw, join(dir, "automated"));

      // Both refs still point to the same commit, so only the branch and approval mode differ.
      const before = ssh.attempts;
      expect(await failure(checkout(target, saved.head, saved.checkoutRevision, "main"))).toContain(
        "Git settings changed",
      );
      expect(await failure(checkout(target, saved.head, defaultPreview.revision))).toContain("Git settings changed");
      expect(await failure(checkout(target, saved.head, selected.revision, "main"))).toContain("Git settings changed");
      expect(ssh.attempts).toBe(before);

      const repo = join(dir, "publisher");
      git(dir, "clone", "-q", "-b", branch, f.origin, repo);
      const published = commit(repo, "changes.txt", "published");
      git(repo, "push", "-q", "origin", branch);
      expect(await failure(checkout(target, selected.head, selected.revision, branch))).toContain("Git branch changed");
      const fresh = await automatedCheckout(store, projectId, [branch], branch);
      await checkout(target, fresh.head, fresh.revision, branch);
      const path = join(target.dir, "project");
      expect(git(path, "branch", "--show-current")).toBe(branch);
      expect(git(path, "rev-parse", "HEAD")).toBe(published);
      expect(await settings({ projectId, action: "get" })).toMatchObject({ branch: "main", revision: saved.revision });
    } finally {
      await target?.close();
      await ssh.close();
    }
  }, 30_000);

  test("rotation during the SSH advertisement invalidates the automation preview", async () => {
    const projectId = (await f.gw.api.createProject({ name: "Rotating key" })).project!.id;
    const key = await settings({ projectId, action: "generate" });
    const ssh = await startPoolGitServer(f.origin, key.publicKey);
    const { url, fingerprint } = ssh;

    try {
      const saved = await settings({
        projectId,
        action: "save",
        revision: key.revision,
        url,
        branch: "main",
        fingerprint,
      });

      ssh.beforeNextUpload(async () => {
        await settings({ projectId, action: "rotate", revision: saved.revision });
      });
      const preview = automatedCheckout(f.gw.core.workerPools.store, projectId, ["main"], undefined);
      expect(await failure(preview)).toContain("Git settings changed");
    } finally {
      await ssh.close();
    }
  }, 15_000);

  test("a moved branch needs fresh approval and only its shallow checkout reaches the worker while the source is offline", async () => {
    const { repo, origin } = f;
    const projectId = f.project.id;
    const branch = "feature/pool";
    git(repo, "switch", "-qc", branch);
    const first = commit(repo, "README.md", "first");
    git(repo, "push", "-q", "origin", branch);
    const key = await settings({ projectId, action: "generate" });
    const ssh = await startPoolGitServer(origin, key.publicKey);
    const { url, fingerprint } = ssh;
    let target: Target | undefined;

    try {
      const saved = await settings({ projectId, action: "save", revision: key.revision, url, branch, fingerprint });
      expect(saved.head).toBe(first);
      expect(saved.checkoutRevision).toMatch(/^[a-f0-9]{64}$/);

      // Incompressible data forces the pack to span multiple worker frames.
      const binary = randomBytes(COPY_FRAME_BYTES + 1024);
      writeFileSync(join(repo, "asset.bin"), binary);
      // The local snapshot policy would block this tracked file. SSH checkout preserves it.
      writeFileSync(join(repo, ".env"), "PUBLIC_LABEL=test\n");
      git(repo, "add", "asset.bin", ".env");
      const published = commit(repo, "README.md", "published");
      git(repo, "push", "-q", "origin", branch);
      commit(repo, "private.txt", "unpushed");
      writeFileSync(join(repo, "README.md"), "working copy");
      writeFileSync(join(repo, "notes.txt"), "untracked");

      target = await workspaceWorker(f.gw, join(dir, "target"));
      const path = join(target.dir, "project");
      const attempts = ssh.attempts;
      expect(await failure(checkout(target, published, saved.checkoutRevision))).toContain("Git settings changed");
      expect(ssh.attempts).toBe(attempts);
      expect(await failure(checkout(target, first, saved.checkoutRevision))).toContain("Git branch changed");
      expect(existsSync(path)).toBe(false);

      const checked = await settings({ projectId, action: "check", revision: saved.revision });
      expect(checked.head).toBe(published);
      expect(checked.checkoutRevision).not.toBe(saved.checkoutRevision);
      const id = await checkout(target, checked.head, checked.checkoutRevision);
      const project = (await f.gw.api.getOverview({})).projects.find((p) => p.id === projectId);
      expect(project?.workspaces.find((w) => w.id === id)).toMatchObject({ rootPath: path, workerId: target.workerId });
      expect(git(path, "rev-parse", "HEAD")).toBe(published);
      expect(git(path, "branch", "--show-current")).toBe(branch);
      expect(git(path, "rev-list", "--count", "HEAD")).toBe("1");
      expect(git(path, "remote", "get-url", "origin")).toBe(url);
      expect(git(path, "status", "--porcelain")).toBe("");
      expect(readFileSync(join(path, "README.md"), "utf8")).toBe("published");
      expect(readFileSync(join(path, ".env"), "utf8")).toBe("PUBLIC_LABEL=test\n");
      expect(readFileSync(join(path, "asset.bin")).equals(binary)).toBe(true);
      expect(existsSync(join(path, "private.txt"))).toBe(false);
      expect(existsSync(join(path, "notes.txt"))).toBe(false);
      const objects = git(path, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)").split("\n");
      const tree = git(origin, "rev-parse", published + "^{tree}");
      const files = git(origin, "ls-tree", "-rt", "--format=%(objectname)", published).split("\n");
      expect(objects.sort()).toEqual([published, tree, ...files].sort());
    } finally {
      await target?.close();
      await ssh.close();
    }
  }, 30_000);
});
