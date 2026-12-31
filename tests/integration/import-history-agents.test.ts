import { expect, spyOn, test } from "bun:test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { toJsonString } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { withSqliteContext } from "@canopy/db/sqlite-client";
import { GatewayStore } from "@canopy/gateway/store";
import { Effect } from "effect";
import { tempDir } from "@canopy/testing";
import { eventually, failure } from "./support/gateway.ts";
import { importFixture } from "./support/imports.ts";
import { commit, git } from "./support/worktrees.ts";

const canary = "xai-CANARYcanaryCANARYcanaryCANARYcanary12";

function transcript(path: string, entries: readonly object[]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
}

function histories(home: string, id: string = crypto.randomUUID()) {
  for (const [cli, homeName, directory] of [
    ["pi", "pi", "project"],
    ["oh-my-pi", "omp", "other"],
  ] as const) {
    transcript(join(home, `.${homeName}`, "agent", "sessions", `${id}.jsonl`), [
      { type: "session", id, cwd: join(home, directory), version: 3 },
      { type: "message", id: "u", parentId: null, message: { role: "user", content: `${cli} prompt ${canary}` } },
      {
        type: "message",
        id: "a",
        parentId: "u",
        message: { role: "assistant", content: [{ type: "text", text: `${cli} reply` }] },
      },
    ]);
  }

  const agy = join(
    home,
    ".gemini",
    "antigravity-cli",
    "brain",
    id,
    ".system_generated",
    "logs",
    "transcript_full.jsonl",
  );

  transcript(agy, [
    {
      type: "USER_INPUT",
      source: "USER_EXPLICIT",
      step_index: 0,
      content: `<USER_REQUEST>\nantigravity prompt ${canary}\n</USER_REQUEST>`,
    },
    { type: "PLANNER_RESPONSE", source: "MODEL", step_index: 1, status: "DONE", content: "antigravity reply" },
  ]);

  return { id, agy };
}

test("Pi, OMP and Antigravity keep separate read-only histories and continue with a matching instance", async () => {
  const dir = tempDir("canopy-import-history-agents-");
  const f = await importFixture(dir, { clis: [], historyAgents: true });

  try {
    const { api } = f.gw;
    const { id, agy } = histories(f.home);
    const commands = spyOn(f.host, "handleCommand");
    const { scanId } = await api.scanImport({ workerId: f.workerId });
    const listed = await api.listImportCandidates({ scanId });
    expect(listed.candidates.map((c) => c.agentCli).sort()).toEqual(["antigravity", "oh-my-pi", "pi"]);
    expect(listed.candidates.every((c) => c.continueMode === "history" && c.reason && c.nativeId === id)).toBe(true);
    expect(toJsonString(ui.ListImportCandidatesResponseSchema, listed)).not.toContain(canary);
    expect(
      await failure(
        api.startImport({
          scanId,
          selection: { allMatching: true, filter: { agentClis: ["antigravity"] } },
          mappings: [{ directory: "", target: { kind: "skip" } }],
        }),
      ),
    ).toContain("Every chosen directory is skipped");

    const project = (await api.createProject({ name: "Pi workspace" })).project!;
    const piDir = join(f.home, "project");

    const workspace = (await api.createWorkspace({ projectId: project.id, workerId: f.workerId, rootPath: piDir }))
      .workspace!;

    const { id: runId } = await api.startImport({
      scanId,
      mode: "continue",
      selection: { allMatching: true },
      mappings: [
        { directory: piDir, target: { kind: "workspace", workspaceId: workspace.id } },
        { directory: join(f.home, "other"), target: { kind: "no_project" } },
      ],
    });

    const run = await eventually(
      () => api.getImportRun({ runId, items: true }),
      (r) => !["running", "paused"].includes(r.status),
    );

    expect(run.items.map((i) => [i.agentCli, i.status, i.error]).sort()).toEqual([
      ["antigravity", "done", ""],
      ["oh-my-pi", "done", ""],
      ["pi", "done", ""],
    ]);
    expect(commands.mock.calls.some(([c]) => c.kind.case === "adoptImportedSession")).toBe(false);

    for (const item of run.items) {
      const snap = await f.snapshot(item.threadId);
      const provider = item.agentCli === "antigravity" ? Provider.ANTIGRAVITY : Provider.ACP;
      expect(snap.thread).toMatchObject({
        provider,
        providerThreadId: "",
        providerProfileId: "",
        import: { agentCli: item.agentCli, mode: "history" },
      });
      expect(snap.thread?.projectId === project.id).toBe(item.agentCli === "pi");

      if (item.agentCli === "antigravity")
        expect(snap.thread?.cwd).toBe(join(f.data, "scratch", f.gw.userId, item.threadId));
      expect(snap.turns.map((t) => t.inputText)).toEqual([`${item.agentCli} prompt [redacted]`]);
      expect(
        snap.items.flatMap((i) => (i.item?.content.case === "agentMessage" ? [i.item.content.value.text] : [])),
      ).toEqual([`${item.agentCli} reply`]);
      expect(await failure(api.sendMessage({ threadId: item.threadId, text: "test" }))).toContain(
        "was imported as history",
      );
    }

    appendFileSync(agy, JSON.stringify({ step_index: 2, type: "ERROR_MESSAGE", content: "new data" }) + "\n");
    const rescanned = await api.scanImport({ workerId: f.workerId });
    const again = await api.listImportCandidates({ scanId: rescanned.scanId });
    expect(again.importable).toBe(0);
    expect(again.candidates.every((c) => c.status === "imported")).toBe(true);

    const ompId = run.items.find((i) => i.agentCli === "oh-my-pi")!.threadId;
    expect(await failure(api.continueImportedThread({ threadId: ompId }))).toContain("Oh My Pi instance");
    // The instance's id and label deliberately name the other CLI. Only the verified command identifies OMP.
    const fixture = new URL("../../apps/worker/src/providers/antigravity/fixtures/agent.ts", import.meta.url);
    writeFileSync(
      join(dir, "omp"),
      `#!${process.execPath}\nprocess.argv.push("--gemini-dir", ${JSON.stringify(join(dir, "acp"))});\nawait import(${JSON.stringify(fixture.href)});\n`,
      { mode: 0o755 },
    );
    await api.saveProviderInstance({
      create: true,
      harness: Provider.ACP,
      id: "pi",
      label: "Pi",
      kind: ProviderProfileKind.NATIVE,
      workerIds: [f.workerId],
      runtime: { binaryPath: "omp", launchArgs: ["acp"] },
    });
    await eventually(
      () => api.getOverview({}),
      (o) =>
        o.workers.find((w) => w.id === f.workerId)?.providerInstances.some((p) => p.id === "pi" && p.available) ===
        true,
    );
    const piId = run.items.find((i) => i.agentCli === "pi")!.threadId;
    expect(await failure(api.continueImportedThread({ threadId: piId }))).toContain("Pi instance");
    const continued = (await api.continueImportedThread({ threadId: ompId })).thread!;
    expect(continued).toMatchObject({ provider: Provider.ACP, providerProfileId: "pi" });

    const actual = await eventually(
      () =>
        Promise.resolve(
          commands.mock.calls.flatMap(([c]) => {
            if (c.kind.case !== "createThread") return [];
            const spec = c.kind.value.thread ?? c.kind.value.profiledThread?.thread;

            return spec?.threadId === continued.id ? [spec] : [];
          })[0],
        ),
      Boolean,
    );

    expect(actual?.instructions).toContain("imported from Oh My Pi");
    expect(actual?.instructions).toContain("User: oh-my-pi prompt [redacted]");
    expect(actual?.instructions).toContain("Assistant: oh-my-pi reply");

    // A CLI may also record a session Canopy started. The profile's id ("pi") is not its CLI.
    const session = await eventually(
      () => api.getThread({ threadId: continued.id }),
      (r) => !!r.thread?.providerThreadId,
    );

    const nativeId = session.thread!.providerThreadId;
    histories(f.home, nativeId);
    const { scanId: latest } = await api.scanImport({ workerId: f.workerId });

    const candidates = (await api.listImportCandidates({ scanId: latest })).candidates.filter(
      (c) => c.nativeId === nativeId,
    );

    expect(candidates.map((c) => [c.agentCli, c.status, c.threadId]).sort()).toEqual([
      ["antigravity", "new", ""],
      ["oh-my-pi", "in_canopy", continued.id],
      ["pi", "new", ""],
    ]);
    const existing = candidates.find((c) => c.agentCli === "oh-my-pi")!;
    expect(await failure(api.startImport({ scanId: latest, selection: { included: [existing.sourceKey] } }))).toContain(
      "already imported",
    );
  } finally {
    await f.close();
  }
}, 60_000);

test("continuing a history in its worktree asks the worker outside a transaction and rechecks the instance", async () => {
  const dir = tempDir("canopy-import-history-worktree-");
  const t3Home = join(dir, "t3");
  mkdirSync(t3Home);
  const f = await importFixture(dir, { clis: [], historyAgents: true, t3Home });

  try {
    const { api } = f.gw;
    histories(f.home);
    const repo = join(f.home, "other");
    const tree = join(dir, "topic");
    git(repo, "init", "-q");
    commit(repo);
    git(repo, "worktree", "add", "-qb", "topic", tree);
    const project = (await api.createProject({ name: "Other" })).project!;

    const workspace = (await api.createWorkspace({ projectId: project.id, workerId: f.workerId, rootPath: repo }))
      .workspace!;

    const { scanId } = await api.scanImport({ workerId: f.workerId });

    const { id: runId } = await api.startImport({
      scanId,
      selection: { allMatching: true, filter: { agentClis: ["oh-my-pi"] } },
      mappings: [{ directory: repo, target: { kind: "workspace", workspaceId: workspace.id } }],
    });

    const run = await eventually(
      () => api.getImportRun({ runId, items: true }),
      (r) => !["running", "paused"].includes(r.status),
    );

    expect(run.items.map((i) => [i.agentCli, i.status, i.error])).toEqual([["oh-my-pi", "done", ""]]);
    const imported = run.items[0]!.threadId;

    // The imported thread works in a registered worktree. Continuing it checks that worktree with the worker.
    const worktree = await f.gw.runtime.runPromise(
      GatewayStore.use((s) =>
        s.insertWorktree({
          id: Bun.randomUUIDv7(),
          owner_user_id: f.gw.userId,
          project_id: project.id,
          workspace_id: workspace.id,
          worker_id: f.workerId,
          repo_root: repo,
          path: tree,
          branch: "topic",
          base_ref: "",
          base_commit: "",
          external: true,
        }),
      ),
    );

    // Placement is immutable after creation; use the prepared transfer privilege in this fixture transaction.
    const hopWorkerId = Bun.randomUUIDv7();
    const hopWorkspaceId = Bun.randomUUIDv7();
    const transferOut = Bun.randomUUIDv7();
    const transferBack = Bun.randomUUIDv7();
    await f.sql((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO workers(id, owner_user_id, name, credential_hash)
              VALUES(${hopWorkerId}, ${f.gw.userId}, 'transfer-hop', 'unused')`;
          yield* sql`INSERT INTO project_workspaces(id, project_id, worker_id, root_path)
              VALUES(${hopWorkspaceId}, ${project.id}, ${hopWorkerId}, ${repo})`;
          yield* sql`INSERT INTO thread_transfers(
                owner_user_id, id, thread_id, family, source_worker_id, target_worker_id,
                source_workspace_id, target_workspace_id, source_cwd, target_cwd, target_worktree_id, state
              ) VALUES (
                ${f.gw.userId}, ${transferOut}, ${imported}, ${JSON.stringify([imported])}, ${f.workerId}, ${hopWorkerId},
                ${workspace.id}, ${hopWorkspaceId}, ${repo}, ${repo}, NULL, 'prepared'
              )`;
          yield* sql`UPDATE threads SET transfer_pending_id=${transferOut} WHERE id=${imported}`;
          yield* withSqliteContext(
            sql,
            "canopy.thread_transfer",
            transferOut,
            sql`UPDATE threads SET worker_id=${hopWorkerId}, workspace_id=${hopWorkspaceId}, cwd=${repo}, worktree_id=NULL, transfer_pending_id=NULL WHERE id=${imported}`,
          );
          yield* sql`DELETE FROM thread_transfers WHERE id=${transferOut}`;
          yield* sql`INSERT INTO thread_transfers(
                owner_user_id, id, thread_id, family, source_worker_id, target_worker_id,
                source_workspace_id, target_workspace_id, source_cwd, target_cwd, target_worktree_id, state
              ) VALUES (
                ${f.gw.userId}, ${transferBack}, ${imported}, ${JSON.stringify([imported])}, ${hopWorkerId}, ${f.workerId},
                ${hopWorkspaceId}, ${workspace.id}, ${repo}, ${tree}, ${worktree.id}, 'prepared'
              )`;
          yield* sql`UPDATE threads SET transfer_pending_id=${transferBack} WHERE id=${imported}`;
          yield* withSqliteContext(
            sql,
            "canopy.thread_transfer",
            transferBack,
            sql`UPDATE threads SET worker_id=${f.workerId}, workspace_id=${workspace.id}, cwd=${tree}, worktree_id=${worktree.id}, transfer_pending_id=NULL WHERE id=${imported}`,
          );
          yield* sql`DELETE FROM thread_transfers WHERE id=${transferBack}`;
          yield* sql`DELETE FROM project_workspaces WHERE id=${hopWorkspaceId}`;
          yield* sql`DELETE FROM workers WHERE id=${hopWorkerId}`;
        }),
      ),
    );
    const fixture = new URL("../../apps/worker/src/providers/antigravity/fixtures/agent.ts", import.meta.url);
    writeFileSync(
      join(dir, "omp"),
      `#!${process.execPath}\nprocess.argv.push("--gemini-dir", ${JSON.stringify(join(dir, "acp"))});\nawait import(${JSON.stringify(fixture.href)});\n`,
      { mode: 0o755 },
    );
    await api.saveProviderInstance({
      create: true,
      harness: Provider.ACP,
      id: "omp",
      label: "OMP",
      kind: ProviderProfileKind.NATIVE,
      workerIds: [f.workerId],
      runtime: { binaryPath: "omp", launchArgs: ["acp"] },
    });
    await eventually(
      () => api.getOverview({}),
      (o) =>
        o.workers.find((w) => w.id === f.workerId)?.providerInstances.some((p) => p.id === "omp" && p.available) ===
        true,
    );

    // Instance changes lock the instance row. While the worker answers, nothing holds it.
    const locks: string[] = [];

    const lockFree = f.beforeCommands(["listGitRefs"], async () => {
      locks.push(
        await f
          .sql((sql) => sql.withTransaction(sql`SELECT id FROM provider_instances WHERE harness='acp' AND id='omp'`))
          .then(
            () => "free",
            () => "locked",
          ),
      );
    });

    const continued = await api.continueImportedThread({ threadId: imported }).finally(lockFree);
    expect(continued.thread).toMatchObject({ providerProfileId: "omp", worktree: { id: worktree.id, path: tree } });
    expect(locks).toContain("free");
    expect(locks).not.toContain("locked");

    const threads = () => f.sql((sql) => sql<{ id: string }>`SELECT id FROM threads WHERE deleted_at IS NULL`);
    const before = (await threads()).length;

    // The instance is disabled after it was chosen. The commit chooses again and writes no thread.
    const disable = f.beforeCommands(["listGitRefs"], async () => {
      await api.setInstanceWorker({ harness: Provider.ACP, id: "omp", workerId: f.workerId, enabled: false });
    });

    expect(await failure(api.continueImportedThread({ threadId: imported }).finally(disable))).toContain(
      "Enable one available Oh My Pi instance",
    );
    expect(await threads()).toHaveLength(before);
  } finally {
    await f.close();
  }
}, 60_000);
