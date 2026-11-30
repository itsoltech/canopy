import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { linkSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { create, toBinary } from "@bufbuild/protobuf";
import { ImportPageSchema, Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDir } from "@canopy/testing";
import { eventually, failure } from "./support/gateway.ts";
import { importFixture } from "./support/imports.ts";

const threadId = "cc32d308-e44d-438b-9ee3-3fe5bae3932f";
const started = "2026-11-23T08:00:00.000Z";
const ended = "2026-11-23T08:01:00.000Z";
const created = "2026-11-21T07:00:00.000Z";
const snoozedUntil = "2099-12-01T12:00:00.000Z";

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
  db.exec("ALTER TABLE projection_threads ADD COLUMN snoozed_until TEXT");
  db.query("UPDATE projection_threads SET created_at=?, snoozed_until=? WHERE thread_id=?").run(
    created,
    snoozedUntil,
    threadId,
  );
}

test.skipIf(!dockerAvailable)(
  "T3 history retries, keeps its archive and recorded agent, and falls back to Codex for older sources",
  async () => {
    const dir = tempDir("canopy-import-t3-");
    const t3Home = join(dir, "home", ".t3", "userdata");
    mkdirSync(t3Home, { recursive: true });
    const database = join(t3Home, "statev2.sqlite");
    const cwd = join(dir, "home", "project");
    writeHistory(database, cwd);
    const f = await importFixture(dir, { clis: ["codex", "claude"], codex: true, claude: true, t3Home });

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
        createdAt: { seconds: BigInt(Date.parse(created) / 1000) },
        snoozedUntil: { seconds: BigInt(Date.parse(snoozedUntil) / 1000) },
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
      writeFileSync(
        join(t3Home, "settings.json"),
        JSON.stringify({
          providerInstances: { team: { driver: "claudeAgent", displayName: "Team", enabled: false } },
        }),
      );
      {
        using db = new Database(database);
        db.exec("ALTER TABLE projection_threads ADD COLUMN model_selection_json TEXT");
        db.query(
          "UPDATE projection_threads SET archived_at=?, branch='queue/fix', model_selection_json=? WHERE thread_id=?",
        ).run(ended, JSON.stringify({ instanceId: "team", model: "sonnet" }), threadId);
      }

      const again = await scan();

      const archivedRun = await api.startImport({
        scanId: again.scanId,
        selection: { included: [again.entry.sourceKey] },
      });

      const archivedItem = await eventually(
        () => api.getImportRun({ runId: archivedRun.id, items: true }),
        (r) => r.status === "completed" || r.status === "failed",
      );

      expect(archivedItem.items[0]?.error).toBe("");
      expect(archivedItem.status).toBe("completed");
      const archived = (await api.getThread({ threadId: archivedItem.items[0]!.threadId })).thread!;
      expect(archived).toMatchObject({
        status: "archived",
        provider: Provider.CLAUDE,
        model: "sonnet",
        providerThreadId: "",
        archivedAt: { seconds: BigInt(Date.parse(ended) / 1000) },
        import: { agentCli: "t3", sourceAgent: "claude", sourceBranch: "queue/fix", mode: "history" },
      });
      const reopened = await api.setThreadArchived({ threadId: archived.id, archived: false });
      expect(reopened.thread).toMatchObject({ status: "idle", providerThreadId: "", import: { mode: "history" } });
      const fresh = (await api.continueImportedThread({ threadId: archived.id })).thread!;
      expect(fresh).toMatchObject({ provider: Provider.CLAUDE, model: "sonnet", workspaceId: workspace.id });
      expect(fresh.archivedAt).toBeUndefined();
      expect(fresh.id).not.toBe(archived.id);
      const { items } = await api.listImportLibrary({ scanId: again.scanId });
      const account = items.find((item) => item.name === "Provider account · Team")!;
      const settings = await api.startImport({ scanId: again.scanId, library: [{ key: account.key }] });

      const applied = await eventually(
        () => api.getImportRun({ runId: settings.id }),
        (r) => r.status === "completed" || r.status === "failed",
      );

      expect(applied.status).toBe("completed");
      // The exact imported account is disabled. A different available Claude login must not receive its history.
      expect(await failure(api.continueImportedThread({ threadId: archived.id }))).toContain(
        "Enable the imported provider account",
      );
      const team = (await api.listProviderInstances({})).instances.find((instance) => instance.label === "Team")!;
      await api.setInstanceWorker({
        harness: Provider.CLAUDE,
        id: team.id,
        workerId: f.workerId,
        enabled: true,
        overrides: {
          homePath: join(f.home, ".claude"),
          binaryPath: fileURLToPath(new URL("./fixtures/instance-claude.ts", import.meta.url)),
        },
      });
      await eventually(
        () => api.getOverview({}),
        (o) =>
          o.workers.some(
            (w) => w.id === f.workerId && w.providerInstances.some((p) => p.id === team.id && p.available),
          ),
      );
      const teamThread = await api.continueImportedThread({ threadId: archived.id });
      expect(teamThread.thread).toMatchObject({
        provider: Provider.CLAUDE,
        providerProfileId: team.id,
        model: "sonnet",
      });
      expect(commands.mock.calls.map(([c]) => c.kind.case)).not.toContain("adoptImportedSession");
      expect(commands.mock.calls.map(([c]) => c.kind.case)).not.toContain("removeImportedCopy");
    } finally {
      await f.close();
      delete process.env["INSTANCE_TRACE"];
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "T3 attachments follow their messages, snapshot, owner limits and undo",
  async () => {
    const dir = tempDir("canopy-import-t3-media-");
    const t3Home = join(dir, "home", ".t3", "userdata");
    const files = join(t3Home, "attachments");
    mkdirSync(files, { recursive: true });
    const database = join(t3Home, "statev2.sqlite");
    writeHistory(database, join(dir, "home", "project"));
    const secret = "fixture-secret-for-t3-media";

    const picture = await sharp({ create: { width: 12, height: 7, channels: 3, background: "#397dc3" } })
      .jpeg()
      .withExif({ IFD0: { ImageDescription: secret } })
      .toBuffer();

    const report = Buffer.from("The key is " + secret);

    const meta = (type: string, name: string, mimeType: string, data: Buffer, ext: string) => {
      const id = threadId + "-" + Bun.randomUUIDv7();
      writeFileSync(join(files, id + ext), data);

      return { type, id, name, mimeType, sizeBytes: data.length };
    };

    const upload = meta("image", "lobby.jpg", "image/jpeg", picture, ".jpg");
    const note = meta("file", `notes-${secret}.txt`, "text/plain", report, ".txt");
    const reply = meta("image", "reply.jpg", "image/jpeg", picture, ".jpg");
    const linked = meta("file", "elsewhere.txt", "text/plain", report, ".txt");
    linkSync(join(files, linked.id + ".txt"), join(dir, "outside.txt"));
    const refused = meta("file", "big.txt", "text/plain", Buffer.alloc(8192, 65), ".txt");
    const remote = { ...upload, id: "https://example.invalid/image", name: "remote.jpg" };
    const mismatch = meta("image", "spoof.jpg", "image/jpeg", report, ".jpg");
    const blob = meta("file", "paper.pdf", "application/pdf", Buffer.from("%PDF-test"), ".pdf");
    {
      using db = new Database(database);
      db.run("ALTER TABLE projection_thread_messages ADD attachments_json TEXT");
      const save = db.query("UPDATE projection_thread_messages SET attachments_json=? WHERE message_id=?");
      save.run(JSON.stringify([upload, note, linked, remote, mismatch, blob, refused]), "first-message");
      save.run(JSON.stringify([reply]), "second-message");
    }

    const f = await importFixture(dir, { clis: ["codex"], t3Home });

    try {
      const commands = spyOn(f.host, "handleCommand");
      writeFileSync(join(f.home, ".codex", "auth.json"), JSON.stringify({ token: secret }));
      const { api } = f.gw;
      const { user } = await api.getSettings({});
      await api.updateUserSettings({
        expectedVersion: user!.version,
        attachmentLimits: { maxFiles: 2, maxFileBytes: 4096n, maxMessageBytes: 8192n },
      });
      const { scanId } = await api.scanImport({ workerId: f.workerId });
      const { candidates } = await api.listImportCandidates({ scanId, filter: { agentClis: ["t3"] } });
      const entry = candidates.find((candidate) => candidate.nativeId === threadId)!;

      // Keep the row, ID, length and format unchanged. Only the bytes on disk differ.
      const picturePath = join(files, upload.id + ".jpg");
      const changed = Buffer.from(picture);
      changed[changed.length - 1] = 0;
      writeFileSync(picturePath, changed);

      const { id: runId } = await api.startImport({
        scanId,
        mode: "history",
        selection: { included: [entry.sourceKey] },
      });

      const endedRun = () =>
        eventually(
          () => api.getImportRun({ runId, items: true }),
          (run) => ["failed", "completed"].includes(run.status),
        );

      const failed = await endedRun();
      expect(failed.items[0]?.error).toContain("changed since the scan");

      writeFileSync(picturePath, picture);
      await api.resumeImportRun({ runId });
      const run = await endedRun();
      expect(run.items[0]?.error).toBe("");
      expect(run.status).toBe("completed");
      const commandIndex = commands.mock.calls.findLastIndex(([request]) => request.kind.case === "readImportPage");
      const response = commands.mock.results[commandIndex];

      if (response?.type !== "return") throw new Error("Missing worker import response");
      const wire = create(ImportPageSchema, (await response.value)?.importPage);
      expect(wire.turns.flatMap((t) => t.attachments)).toHaveLength(4);
      expect(Buffer.from(toBinary(ImportPageSchema, wire)).includes(secret)).toBe(false);
      const history = await f.snapshot(run.items[0]!.threadId);
      const turn = history.turns[0]!;
      expect(turn.attachments.map((file) => file.name)).toEqual(["lobby.jpg", "notes-[redacted].txt"]);
      expect(turn.inputText).toContain("elsewhere.txt (text/plain");
      expect(turn.inputText).toContain("linked files are skipped");
      expect(turn.inputText).toContain("remote.jpg");
      expect(turn.inputText).toContain("no local attachment");
      expect(turn.inputText).toContain("spoof.jpg");
      expect(turn.inputText).toContain("file content does not match");
      expect(turn.inputText).toContain("paper.pdf");
      expect(turn.inputText).toContain("unsupported file type");
      expect(turn.inputText).toContain("big.txt skipped: exceeds the attachment limits");
      const image = turn.attachments[0]!;
      expect(image).toMatchObject({ kind: "image", width: 12, height: 7, hasThumbnail: true });
      const downloaded = await api.getAttachment({ attachmentId: image.id });
      expect((await sharp(downloaded.data).metadata()).exif).toBeUndefined();
      expect(Buffer.from(downloaded.data).includes(secret)).toBe(false);
      const text = await api.getAttachment({ attachmentId: turn.attachments[1]!.id });
      expect(Buffer.from(text.data).toString()).toBe("The key is [redacted]");
      const gallery = history.items.find((row) => row.item?.content.case === "imageGallery")?.item?.content;
      expect(gallery?.case === "imageGallery" && gallery.value.images.map((img) => img.name)).toEqual(["reply.jpg"]);
      expect(
        await f.sql((sql) => sql`SELECT id FROM attachments WHERE thread_id=${run.items[0]!.threadId}::uuid`),
      ).toHaveLength(3);

      await api.undoImportRun({ runId });
      expect(await failure(api.getAttachment({ attachmentId: image.id }))).toContain("not found");
      expect(readFileSync(picturePath)).toEqual(picture);
    } finally {
      await f.close();
    }
  },
  60_000,
);
