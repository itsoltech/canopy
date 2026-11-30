import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDir } from "@canopy/testing";
import { eventually, failure } from "./support/gateway.ts";
import { importFixture } from "./support/imports.ts";

const threadId = "cc32d308-e44d-438b-9ee3-3fe5bae3932f";
const started = "2026-11-23T08:00:00.000Z";
const ended = "2026-11-23T08:01:00.000Z";

/** A migrated T3 store can hold transcripts in the legacy projection alongside newer forks. */
function writeHistory(database: string, cwd: string) {
  using db = new Database(database, { create: true });
  db.exec(`
    CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, workspace_root TEXT);
    CREATE TABLE projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, title TEXT, worktree_path TEXT,
      branch TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT, archived_at TEXT);
    CREATE TABLE projection_thread_messages (message_id TEXT PRIMARY KEY, thread_id TEXT, role TEXT, text TEXT,
      created_at TEXT, updated_at TEXT, is_streaming INTEGER, turn_id TEXT);
    CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, title TEXT,
      created_at TEXT, updated_at TEXT, deleted_at TEXT, payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_messages (message_id TEXT PRIMARY KEY, thread_id TEXT, role TEXT,
      streaming INTEGER, created_at TEXT, updated_at TEXT, payload_json TEXT);
  `);
  db.query("INSERT INTO projection_projects VALUES ('project', ?)").run(cwd);
  const fork = db.query("INSERT INTO orchestration_v2_projection_threads VALUES (?, 'project', ?, ?, ?, NULL, ?)");
  const forkedFrom = { type: "run", threadId: "missing-parent", runId: "missing-run" };
  const lineage = { parentThreadId: "missing-parent", relationshipToParent: "fork" };
  fork.run("orphan", "Orphaned fork", started, ended, JSON.stringify({ forkedFrom, lineage }));
  fork.run(
    "side-chat",
    "Empty side chat",
    started,
    ended,
    JSON.stringify({ forkedFrom, lineage: { ...lineage, sideChat: true } }),
  );
  db.query(
    "INSERT INTO projection_threads VALUES (?, 'project', 'Investigate queues', NULL, NULL, ?, ?, NULL, NULL)",
  ).run(threadId, started, ended);
  const add = db.query("INSERT INTO projection_thread_messages VALUES (?, ?, ?, ?, ?, ?, 0, 'first-turn')");
  add.run("first-message", threadId, "user", "Where is my queued job?", started, started);
  add.run("second-message", threadId, "assistant", "It is running on worker four.", ended, ended);
}

test.skipIf(!dockerAvailable)(
  "T3 Code history can be retried, continued in Codex, and removed",
  async () => {
    const dir = tempDir("canopy-import-t3-");
    const t3Home = join(dir, "home", ".t3", "userdata");
    mkdirSync(t3Home, { recursive: true });
    const database = join(t3Home, "statev2.sqlite");
    const cwd = join(dir, "home", "project");
    writeHistory(database, cwd);
    const f = await importFixture(dir, { clis: ["codex"], codex: true, t3Home });

    try {
      const { api } = f.gw;
      const commands = spyOn(f.host, "handleCommand");

      const scan = async () => {
        const { scanId } = await api.scanImport({ workerId: f.workerId });
        const { candidates, importable } = await api.listImportCandidates({ scanId, filter: { agentClis: ["t3"] } });
        expect(candidates).toHaveLength(3);
        expect(candidates.find((c) => c.nativeId === "side-chat")).toMatchObject({ status: "unavailable", bytes: 0n });

        return {
          scanId,
          importable,
          entry: candidates.find((c) => c.nativeId === threadId)!,
          fork: candidates.find((c) => c.nativeId === "orphan")!,
        };
      };

      const { scanId, entry, fork, importable } = await scan();
      expect(importable).toBe(1);
      expect(fork.status).toBe("unavailable");
      expect(fork.reason).toContain("inherited history is unavailable");
      expect(await failure(api.startImport({ scanId, selection: { included: [fork.sourceKey] } }))).toContain(
        "Choose at least one thread or setting",
      );
      expect(entry).toMatchObject({
        agentCli: "t3",
        title: "Investigate queues",
        cwd,
        cwdExists: true,
        status: "new",
        continueMode: "history",
      });
      const project = (await api.createProject({ name: "Queues" })).project!;

      const workspace = (await api.createWorkspace({ projectId: project.id, workerId: f.workerId, rootPath: cwd }))
        .workspace!;

      // Lose the source between preview and start. Retry reads the original snapshot after the file returns.
      const moved = join(dir, "temporarily-offline.sqlite");
      renameSync(database, moved);

      const { id: runId } = await api.startImport({
        scanId,
        mode: "continue",
        selection: { included: [entry.sourceKey] },
        mappings: [{ directory: cwd, target: { kind: "workspace", workspaceId: workspace.id } }],
      });

      const finished = () =>
        eventually(
          () => api.getImportRun({ runId, items: true }),
          (r) => r.status === "failed" || r.status === "completed",
        );

      const interrupted = await finished();
      expect(interrupted).toMatchObject({ status: "failed", failed: 1 });
      expect(interrupted.items[0]?.error).toContain("T3");
      renameSync(moved, database);
      await api.resumeImportRun({ runId });
      const run = await finished();
      expect(run).toMatchObject({
        status: "completed",
        items: [{ status: "done", agentCli: "t3", continueMode: "history", error: "" }],
      });
      const imported = run.items[0]!.threadId;
      const history = await f.snapshot(imported);
      expect(history.thread).toMatchObject({
        projectId: project.id,
        provider: Provider.CODEX,
        providerThreadId: "",
        import: { agentCli: "t3", mode: "history" },
      });
      expect(history.turns.map((t) => t.inputText)).toEqual(["Where is my queued job?"]);
      expect(await failure(api.sendMessage({ threadId: imported, text: "resume" }))).toContain("imported as history");

      const continued = (await api.continueImportedThread({ threadId: imported })).thread!;
      expect(continued).toMatchObject({ provider: Provider.CODEX, workspaceId: workspace.id });

      const handoff = await eventually(
        () =>
          Promise.resolve(
            commands.mock.calls.flatMap(([cmd]) => {
              if (cmd.kind.case !== "createThread") return [];
              const spec = cmd.kind.value.thread ?? cmd.kind.value.profiledThread?.thread;

              return spec?.threadId === continued.id ? [spec.instructions] : [];
            })[0],
          ),
        Boolean,
      );

      expect(handoff).toContain("imported from T3 Code");
      expect(handoff).toContain("User: Where is my queued job?");
      expect(handoff).toContain("Assistant: It is running on worker four.");

      {
        using db = new Database(database);
        db.query(
          "INSERT INTO projection_thread_messages VALUES ('new-message', ?, 'user', 'What changed?', ?, ?, 0, 'next-turn')",
        ).run(threadId, "2026-11-24T08:00:00Z", "2026-11-24T08:00:00Z");
      }

      const grown = await scan();
      expect(grown.entry.bytes).toBeGreaterThan(entry.bytes);
      expect(grown.entry.status).toBe("imported");
      expect(
        await failure(api.startImport({ scanId: grown.scanId, selection: { included: [grown.entry.sourceKey] } })),
      ).toContain("already imported");
      expect((await api.undoImportRun({ runId })).status).toBe("undone");
      expect((await scan()).entry.status).toBe("new");
      expect(commands.mock.calls.map(([c]) => c.kind.case)).not.toContain("adoptImportedSession");
      expect(commands.mock.calls.map(([c]) => c.kind.case)).not.toContain("removeImportedCopy");
    } finally {
      await f.close();
      delete process.env["INSTANCE_TRACE"];
    }
  },
  60_000,
);
