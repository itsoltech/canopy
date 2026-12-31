import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { toJsonString } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { treeFingerprint } from "../../apps/worker/src/import/fixtures/install.ts";
import { eventually, failure } from "./support/gateway.ts";
import { importFixture } from "./support/imports.ts";

/** Settings → Import, stage 1 (docs/import.md): scan and preview over the worker link, owner-scoped and read-only. */
describe("CLI import: discovery and preview", () => {
  const dir = tempDir("canopy-import-scan-");
  const CANARY = "xai-CANARYcanaryCANARYcanaryCANARYcanary12";
  let f: Awaited<ReturnType<typeof importFixture>>;

  beforeAll(async () => {
    f = await importFixture(dir);
    // A secret in the Grok login file and inside a prompt: the scan must not carry it.
    writeFileSync(join(f.home, ".grok", "auth.json"), JSON.stringify({ api_key: CANARY }));
    const claude = join(f.home, ".claude", "projects", "-planted");
    mkdirSync(claude, { recursive: true });
    const id = crypto.randomUUID();
    writeFileSync(
      join(claude, `${id}.jsonl`),
      `${JSON.stringify({ type: "user", uuid: "u", sessionId: id, cwd: join(f.home, "project"), timestamp: "2026-11-01T10:00:00Z", version: "2.1.308", message: { role: "user", content: `use ${CANARY} for the deploy` } })}\n`,
    );
  }, 120_000);

  afterEach(async () => {
    await f?.restore();
  });

  afterAll(async () => {
    await f?.close();
  });

  test("scans the worker's CLI homes without changing them and lists candidates by directory", async () => {
    const before = treeFingerprint(f.home);
    const scan = await f.gw.api.scanImport({ workerId: f.workerId });
    expect(treeFingerprint(f.home)).toBe(before);
    expect(scan.overview.map((o) => [o.agentCli, o.threads])).toEqual([
      ["claude", 3],
      ["codex", 2],
      ["grok", 1],
    ]);
    expect(toJsonString(ui.ScanImportResponseSchema, scan)).not.toContain(CANARY);

    const all = await f.gw.api.listImportCandidates({ scanId: scan.scanId, filter: { includeSubagents: true } });
    expect(all.total).toBe(6);
    expect(all.groups.map((g) => g.directory).sort()).toEqual([join(f.home, "other"), join(f.home, "project")]);
    expect(all.groups.every((g) => g.suggestion?.kind === "create_project")).toBe(true);
    expect(all.candidates.every((c) => c.continueMode === "native")).toBe(true);
    expect(all.candidates.every((c) => c.status === "new")).toBe(true);
    expect(all.importable).toBe(6);
    const planted = all.candidates.find((c) => c.flaggedSecrets > 0)!;
    expect(planted.preview).toContain("[redacted]");
    expect(toJsonString(ui.ListImportCandidatesResponseSchema, all)).not.toContain(CANARY);

    const codex = await f.gw.api.listImportCandidates({
      scanId: scan.scanId,
      filter: { agentClis: ["codex"], directory: join(f.home, "project") },
    });

    expect(codex.candidates.map((c) => c.agentCli)).toEqual(["codex"]);

    const old = await f.gw.api.listImportCandidates({
      scanId: scan.scanId,
      filter: { until: timestampFromMs(Date.parse("2000-01-01")) },
    });

    expect(old.total).toBe(0);
    const searched = await f.gw.api.listImportCandidates({ scanId: scan.scanId, filter: { search: "fixture_other" } });
    expect(searched.candidates.map((c) => c.preview)).toEqual(["Hello from FIXTURE_OTHER", "Hello from FIXTURE_OTHER"]);
  });

  test("suggests an existing project's workspace for directories inside it", async () => {
    const project = (await f.gw.api.createProject({ name: "Fixture project" })).project!;
    await f.gw.api.createWorkspace({ projectId: project.id, workerId: f.workerId, rootPath: join(f.home, "project") });
    const scan = await f.gw.api.scanImport({ workerId: f.workerId });
    const list = await f.gw.api.listImportCandidates({ scanId: scan.scanId });
    const group = list.groups.find((g) => g.directory === join(f.home, "project"))!;
    expect(group.suggestion).toMatchObject({
      kind: "workspace",
      projectId: project.id,
      projectName: "Fixture project",
    });
  });

  test("refuses other owners' workers, workers without the capability, and unknown or expired scans", async () => {
    const other = await f.gw.runtime.runPromise(
      (await import("@canopy/gateway/store")).GatewayStore.use((s) => s.ensureUser("other@localhost", "Other")),
    );

    const foreign = await f.gw.addWorker("Someone else's laptop");
    await f.sql((sql) => sql`UPDATE workers SET owner_user_id = ${other} WHERE id = ${foreign.workerId}`);
    expect(
      await failure(
        f.gw.api.scanImport({
          workerId: foreign.workerId,
          directories: { claudeConfigDirs: [dir], expectedConfigVersion: 1n },
        }),
      ),
    ).toContain("Worker not found");
    expect(await failure(f.gw.api.scanImport({ workerId: "not-a-uuid" }))).toContain("Worker not found");
    // The fixture gateway's scripted worker does not announce cli_import_v1; the UI offers import only on one that does.
    expect(await failure(f.gw.api.scanImport({ workerId: f.gw.workerId }))).toContain("Update the worker");
    const workers = (await f.gw.api.getOverview({})).workers;
    expect(workers.find((w) => w.id === f.workerId)?.cliImport).toBe(true);
    expect(workers.find((w) => w.id === f.gw.workerId)?.cliImport).toBe(false);
    expect(await failure(f.gw.api.listImportCandidates({ scanId: crypto.randomUUID() }))).toContain("expired");
  });

  test("saves additional Claude homes on the worker, reads the selected account and preserves its source on rescan", async () => {
    const sessionId = crypto.randomUUID();

    function writeProfile(name: "work" | "personal") {
      const home = join(dir, name);
      const project = join(home, "projects", "-profile");
      mkdirSync(project, { recursive: true });
      writeFileSync(join(home, "settings.json"), JSON.stringify({ model: name === "work" ? "opus" : "sonnet" }));
      writeFileSync(join(home, "CLAUDE.md"), `Instructions for ${name}.`);
      writeFileSync(
        join(project, `${sessionId}.jsonl`),
        JSON.stringify({
          type: "user",
          uuid: crypto.randomUUID(),
          sessionId,
          cwd: join(f.home, "project"),
          version: "2.1.308",
          timestamp: "2026-11-01T12:00:00Z",
          message: { role: "user", content: `Read the ${name} account` },
        }) + "\n",
      );

      return home;
    }

    const work = writeProfile("work");
    const personal = writeProfile("personal");
    const profiles = [work, personal];
    const before = profiles.map(treeFingerprint);
    const workerId = f.workerId;
    const initial = await f.gw.api.scanImport({ workerId });
    expect(initial.overview.some((root) => profiles.includes(root.rootPath))).toBe(false);

    const update = (claudeConfigDirs: string[], expectedConfigVersion: bigint) =>
      f.gw.api.scanImport({ workerId, directories: { claudeConfigDirs, expectedConfigVersion } });

    expect(await failure(update(["relative-directory"], initial.workerConfigVersion))).toContain("absolute directory");
    const missing = join(dir, "missing-account");

    const saved = await update(
      [work, `~/${relative(homedir(), personal)}`, personal, missing],
      initial.workerConfigVersion,
    );

    expect(saved.overview.find((root) => root.rootPath === missing)?.problem).toContain("Check its path");
    const roots = saved.overview.filter((root) => profiles.includes(root.rootPath));
    expect(roots.map((root) => [root.rootPath, root.threads])).toEqual([
      [work, 1],
      [personal, 1],
    ]);
    expect(await failure(update([], initial.workerConfigVersion))).toContain("configuration changed");

    const { candidates } = await f.gw.api.listImportCandidates({ scanId: saved.scanId });
    const copies = candidates.filter((item) => item.nativeId === sessionId);
    expect(copies.map((item) => item.sourceDirectory).sort()).toEqual(profiles.toSorted());
    expect(copies.every((item) => item.continueMode === "history")).toBe(true);
    const choice = copies.find((item) => item.sourceDirectory === personal)!;
    expect(choice.preview).toBe("Read the personal account");

    const { items } = await f.gw.api.listImportLibrary({ scanId: saved.scanId });
    const models = items.filter((item) => item.name === "Default model for Claude Code");
    expect(models.map((m) => [m.sourceDirectory, m.proposed, m.suggested])).toEqual([
      [work, "opus", false],
      [personal, "sonnet", false],
    ]);
    expect(
      await failure(
        f.gw.api.startImport({
          scanId: saved.scanId,
          library: models.map((model) => ({ key: model.key })),
        }),
      ),
    ).toContain("Choose one default model");
    const document = items.find((item) => item.kind === "instruction" && item.sourceDirectory === personal)!;

    const run = await f.gw.api.startImport({
      scanId: saved.scanId,
      selection: { included: [choice.sourceKey] },
      library: [{ key: document.key }],
      mode: "continue",
    });

    const done = await eventually(
      () => f.gw.api.getImportRun({ runId: run.id, items: true }),
      (result) => result.status === "completed",
      15_000,
    );

    expect(done).toMatchObject({ status: "completed", done: 1, failed: 0 });
    expect(done.library[0]?.status).toBe("done");
    const history = await f.snapshot(done.items[0]!.threadId);
    expect(history.turns.map((turn) => turn.inputText)).toEqual(["Read the personal account"]);
    expect(history.thread?.import?.mode).toBe("history");
    const environment = await f.gw.core.environment.snapshot();
    expect(environment.documents.find((doc) => doc.name === document.name)?.fragments[0]?.content).toBe(
      "Instructions for personal.",
    );

    f.disconnect();
    await f.connect();
    const later = await f.gw.api.scanImport({ workerId });
    const list = await f.gw.api.listImportCandidates({ scanId: later.scanId });
    expect(list.candidates.find((item) => item.sourceKey === choice.sourceKey)?.status).toBe("imported");
    expect(list.candidates.find((item) => item.nativeId === sessionId && item.sourceDirectory === work)?.status).toBe(
      "new",
    );
    expect(profiles.map(treeFingerprint)).toEqual(before);

    const cleared = await update([], later.workerConfigVersion);
    expect(cleared.overview.some((root) => profiles.includes(root.rootPath))).toBe(false);
  }, 30_000);

  test("an offline worker cannot be scanned", async () => {
    f.disconnect();

    try {
      await eventually(
        () => f.gw.api.getOverview({}),
        (overview) => overview.workers.some((worker) => worker.id === f.workerId && !worker.online),
      );
      expect(await failure(f.gw.api.scanImport({ workerId: f.workerId }))).toContain("offline");
    } finally {
      await f.connect();
    }
  });
});
