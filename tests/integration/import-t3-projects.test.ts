import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { dockerAvailable } from "@canopy/db/testing";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { eventually, failure } from "./support/gateway.ts";
import { importFixture } from "./support/imports.ts";
import { commit, git } from "./support/worktrees.ts";

const time = "2026-11-24T11:00:00Z";

function inventory(dir: string, t3: string) {
  const checkout = join(dir, "repo");
  const worktree = join(dir, "topic");
  const nested = join(checkout, "nested");
  const empty = join(dir, "empty");
  const ignored = join(dir, "ignored");
  const missing = join(dir, "missing");
  const explicit = join(ignored, "explicit");

  for (const path of [nested, empty, explicit, t3]) mkdirSync(path, { recursive: true });
  git(checkout, "init", "-q");
  commit(checkout);
  git(checkout, "worktree", "add", "-qb", "topic", worktree);

  const projects =
    "CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT, workspace_root TEXT, deleted_at TEXT)";

  using old = new Database(join(t3, "state.sqlite"), { create: true });
  old.exec(projects);
  old.query("INSERT INTO projection_projects VALUES('gone','Removed before migration',?,NULL)").run(empty);
  using db = new Database(join(t3, "statev2.sqlite"), { create: true });
  db.exec(projects);
  db.exec(`CREATE TABLE projection_threads(thread_id TEXT PRIMARY KEY, project_id TEXT, title TEXT, worktree_path TEXT, branch TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE projection_thread_messages(message_id TEXT PRIMARY KEY, thread_id TEXT, role TEXT, text TEXT, created_at TEXT, updated_at TEXT, is_streaming INTEGER);`);
  const add = db.query("INSERT INTO projection_projects VALUES(?,?,?,?)");
  add.run("repo", "Queues and jobs", checkout, null);
  add.run("empty", "Backlog", empty, null);
  add.run("ignored", "Independent", ignored, null);
  add.run("missing", "Offline", missing, null);
  add.run("gone", "Removed", empty, time);

  function thread(id: string, project: string, worktree: string | null) {
    db.query("INSERT INTO projection_threads VALUES(?,?,?,?,NULL,?,?,NULL)").run(id, project, id, worktree, time, time);
    db.query("INSERT INTO projection_thread_messages VALUES(?,?,'user','First turn',?,?,0)").run(id, id, time, time);
  }

  thread("nested", "repo", nested);
  thread("external", "repo", worktree);
  thread("missing", "missing", worktree);
  thread("orphan", "unknown", worktree);
  thread("explicit", "ignored", explicit);
  thread("unchecked", "ignored", null);
  thread("deleted", "gone", worktree);

  return { checkout, worktree, nested, empty, ignored, explicit, missing };
}

test.skipIf(!dockerAvailable)(
  "T3 projects keep titles, independent selection and verified worktrees across import retries",
  async () => {
    const dir = tempDir("canopy-import-projects-");
    const t3Home = join(dir, "t3");
    const paths = inventory(dir, t3Home);
    const f = await importFixture(dir, { clis: [], t3Home });

    try {
      const { api } = f.gw;
      const { workerId } = f;

      // A project on the same worker belongs to another owner and cannot be returned or used as a target.
      const foreign = await f.gw.runtime.runPromise(
        GatewayStore.use((store) => store.ensureUser("other@localhost", "Other")),
      );

      const project = await f.gw.runtime.runPromise(
        GatewayStore.use((store) => store.createProject(foreign, "Private title")),
      );

      const hidden = await f.gw.runtime.runPromise(
        GatewayStore.use((store) =>
          store.createWorkspace({ projectId: project.id, workerId, rootPath: paths.checkout, label: "" }),
        ),
      );

      const { projects, scanId } = await api.scanImport({ workerId });
      expect(projects.map((p) => [p.name, p.directory, p.available])).toEqual([
        ["Backlog", paths.empty, true],
        ["Independent", paths.ignored, true],
        ["Offline", paths.missing, false],
        ["Queues and jobs", paths.checkout, true],
      ]);

      const add = (directory: string, displayName: string) =>
        api.addProject({
          workerId,
          source: { case: "directoryPath", value: directory },
          displayName,
        });

      const [a, b] = await Promise.all([add(paths.empty, "Backlog"), add(paths.empty, "Backlog")]);
      expect(a.workspace?.id).toBe(b.workspace?.id);
      expect(a.project?.name).toBe("Backlog");
      expect((await add(paths.empty, "Other source title")).project?.name).toBe("Backlog");
      expect(await failure(add(paths.missing, "Offline"))).toContain("No such directory");
      const moved = join(dir, "relocated");
      renameSync(paths.empty, moved);
      symlinkSync(paths.ignored, paths.empty, "dir");
      expect(await failure(add(paths.empty, "Backlog"))).toContain("directory changed since the scan");
      unlinkSync(paths.empty);
      renameSync(moved, paths.empty);

      const { candidates, groups } = await api.listImportCandidates({ scanId, filter: { agentClis: ["t3"] } });
      expect(candidates.map((t) => t.title).sort()).toEqual([
        "explicit",
        "external",
        "missing",
        "nested",
        "orphan",
        "unchecked",
      ]);
      expect(candidates.find((t) => t.title === "orphan")).toMatchObject({ cwd: "", cwdExists: false });
      expect(candidates.find((t) => t.title === "missing")).toMatchObject({ cwdExists: false });
      expect(groups.find((g) => g.directory === paths.worktree)?.suggestion?.kind).toBe("per_thread");
      const nested = candidates.find((t) => t.title === "nested")!;
      expect(groups.find((g) => g.directory === paths.nested)).toMatchObject({
        sourceProjectDirectory: paths.checkout,
        suggestion: { kind: "create_project", projectName: "Queues and jobs" },
      });
      expect(
        await failure(
          api.startImport({
            scanId,
            selection: { included: [nested.sourceKey] },
            mappings: [{ directory: nested.cwd, target: { kind: "workspace", workspaceId: hidden.id } }],
          }),
        ),
      ).toContain("not on this worker");

      const unchecked = candidates.find((t) => t.title === "unchecked")!;
      expect(
        await failure(
          api.startImport({
            scanId,
            selection: { included: [nested.sourceKey, unchecked.sourceKey] },
            mappings: [{ directory: unchecked.cwd, target: { kind: "workspace", workspaceId: hidden.id } }],
          }),
        ),
      ).toContain("not on this worker");
      expect((await api.getOverview({})).projects.filter((p) => p.kind !== "scratch").map((p) => p.name)).toEqual([
        "Backlog",
      ]);

      // The plan creates projects and adopts a worktree in one transaction, but asks the worker outside it: the
      // module admission lock that transaction takes first is free while the worker answers.
      const asked: [string | undefined, boolean][] = [];

      const restore = f.beforeCommands(["listDirectory", "listGitRefs"], async (kind) => {
        const [lock] = await f.sql(
          (sql) => sql<{ free: boolean }>`
            SELECT pg_try_advisory_xact_lock(hashtextextended('canopy.owner_modules:' || ${f.gw.userId}::uuid::text, 0)) AS free`,
        );

        asked.push([kind, lock?.free === true]);
      });

      const run = await api
        .startImport({
          scanId,
          selection: { allMatching: true },
          excludedProjectDirectories: [paths.ignored],
          mappings: [{ directory: paths.explicit, target: { kind: "create_project" } }],
        })
        .finally(restore);

      expect(new Set(asked.map(([kind]) => kind))).toEqual(new Set(["listDirectory", "listGitRefs"]));
      expect(asked.filter(([, free]) => !free)).toEqual([]);

      const done = await eventually(
        () => api.getImportRun({ runId: run.id, items: true }),
        (r) => r.status === "completed" || r.status === "failed",
      );

      expect(done.items.map((i) => i.error)).toEqual(Array(6).fill(""));
      const visible = (await api.getOverview({})).projects;
      expect(
        visible
          .filter((p) => p.kind !== "scratch")
          .map((p) => p.name)
          .sort(),
      ).toEqual(["Backlog", "Independent", "Queues and jobs"]);
      const added = visible.find((p) => p.name === "Queues and jobs")!;
      expect(added.id).not.toBe(project.id);
      expect(added.workspaces.map((w) => w.rootPath)).toEqual([paths.checkout]);

      const thread = async (name: string) =>
        (await f.snapshot(done.items.find((i) => i.title === name)!.threadId)).thread;

      expect(await thread("explicit")).toMatchObject({
        projectId: visible.find((p) => p.name === "Independent")!.id,
        cwd: paths.explicit,
      });
      expect(await thread("nested")).toMatchObject({ workspaceId: added.workspaces[0]!.id, cwd: paths.nested });
      expect(await thread("external")).toMatchObject({
        workspaceId: added.workspaces[0]!.id,
        cwd: paths.worktree,
        worktree: { path: paths.worktree, external: true },
      });
      const scratch = visible.find((p) => p.kind === "scratch")!;

      for (const name of ["unchecked", "missing", "orphan"]) {
        const imported = await thread(name);
        expect(imported).toMatchObject({
          projectId: scratch.id,
          cwd: join(f.data, "scratch", f.gw.userId, imported!.id),
        });
      }

      // Rechecking the same scan now suggests the Canopy workspace. Re-adding leaves its Canopy name intact.
      await api.renameProject({ projectId: added.id, name: "Current title" });
      expect((await add(paths.checkout, "Queues and jobs")).project?.name).toBe("Current title");
      const again = await api.listImportCandidates({ scanId, filter: { agentClis: ["t3"] } });
      expect(again.groups.find((g) => g.directory === paths.nested)?.suggestion).toMatchObject({
        kind: "workspace",
        projectId: added.id,
        projectName: "Current title",
      });
    } finally {
      await f.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "an excluded empty T3 project leaves an independently selected CLI history at its ordinary target",
  async () => {
    const dir = tempDir("canopy-import-project-cli-");
    const t3Home = join(dir, "t3");
    const cwd = join(dir, "home", "project");
    mkdirSync(t3Home);
    {
      using db = new Database(join(t3Home, "statev2.sqlite"), { create: true });
      db.exec("CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT, workspace_root TEXT)");
      db.query("INSERT INTO projection_projects VALUES('project','T3 title',?)").run(cwd);
    }

    const f = await importFixture(dir, { clis: ["codex"], t3Home });

    try {
      const { api } = f.gw;
      const { scanId } = await api.scanImport({ workerId: f.workerId });
      const list = await api.listImportCandidates({ scanId, filter: { agentClis: ["codex"] } });
      expect(list.groups.find((g) => g.directory === cwd)).toMatchObject({
        sourceProjectDirectory: "",
        suggestion: { kind: "create_project", projectName: "" },
      });
      const entry = list.candidates.find((c) => c.cwd === cwd)!;

      const run = await api.startImport({
        scanId,
        mode: "history",
        selection: { included: [entry.sourceKey] },
        excludedProjectDirectories: [cwd, ""],
      });

      const done = await eventually(
        () => api.getImportRun({ runId: run.id, items: true }),
        (r) => r.status === "completed" || r.status === "failed",
      );

      expect(done.items[0]?.status).toBe("done");
      const project = (await api.getOverview({})).projects.find((p) => p.name === "project")!;
      expect((await f.snapshot(done.items[0]!.threadId)).thread).toMatchObject({ projectId: project.id, cwd });
    } finally {
      await f.close();
    }
  },
  60_000,
);
