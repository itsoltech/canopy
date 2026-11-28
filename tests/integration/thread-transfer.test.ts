import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema, PermissionMode, Provider, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { eventually, failure, startTestGateway, type TestGateway } from "./support/gateway.ts";
import { inputRecords, probeRecords } from "./fixtures/instance-probe.ts";
import { startWorker } from "./support/transfer-worker.ts";
import { commit, git } from "./support/worktrees.ts";

/**
 * Moving a thread to another worker of the same gateway (docs/thread-transfers.md): two real workers with real Git
 * and Claude/Codex wire fixtures. The move carries the conversation's session, unpushed commits, staged, unstaged and new
 * files and a chosen .env; the next turn resumes the same Codex thread in the new worktree on the other worker. A
 * move that fails after the freeze rolls back and leaves the thread working where it was.
 */

describe.skipIf(!dockerAvailable)("moving a thread to another worker", () => {
  const dir = tempDir("canopy-thread-transfer-");
  const previousTrace = process.env["INSTANCE_TRACE"];
  let gw: TestGateway;
  let a: Awaited<ReturnType<typeof startWorker>>;
  let b: Awaited<ReturnType<typeof startWorker>>;
  let project: ui.Project;
  let workspaceA: ui.Workspace;
  let workspaceB: ui.Workspace;
  let plainB: ui.Workspace;

  const sql = <A>(query: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) =>
    gw.runtime.runPromise(Effect.flatMap(SqlClient.SqlClient, query));

  const thread = (id: string) => gw.runtime.runPromise(GatewayStore.use((s) => s.thread(id)));

  beforeAll(async () => {
    process.env["INSTANCE_TRACE"] = join(dir, "trace.jsonl");
    const origin = join(dir, "origin.git");
    const seed = join(dir, "seed");
    git(dir, "init", "-q", "--bare", "-b", "main", origin);
    git(dir, "clone", "-q", origin, seed);
    writeFileSync(join(seed, ".gitignore"), ".env\nnode_modules/\n");
    git(seed, "add", ".gitignore");
    commit(seed, "app.txt", "one\ntwo\n");
    git(seed, "push", "-qu", "origin", "main");
    const repoA = join(dir, "repo-a");
    const repoB = join(dir, "repo-b");
    const plain = join(dir, "plain-b");
    git(dir, "clone", "-q", origin, repoA);
    git(dir, "clone", "-q", origin, repoB);
    mkdirSync(plain);
    gw = await startTestGateway();
    a = await startWorker(gw, join(dir, "a"), "Laptop", true);
    b = await startWorker(gw, join(dir, "b"), "Office", true);
    project = (await gw.api.createProject({ name: "Transfer" })).project!;
    workspaceA = (await gw.api.createWorkspace({ projectId: project.id, workerId: a.workerId, rootPath: repoA }))
      .workspace!;
    workspaceB = (await gw.api.createWorkspace({ projectId: project.id, workerId: b.workerId, rootPath: repoB }))
      .workspace!;
    plainB = (await gw.api.createWorkspace({ projectId: project.id, workerId: b.workerId, rootPath: plain }))
      .workspace!;
  }, 120_000);

  afterAll(async () => {
    try {
      await a?.close();
      await b?.close();
      await gw?.close();
    } finally {
      if (previousTrace === undefined) delete process.env["INSTANCE_TRACE"];
      else process.env["INSTANCE_TRACE"] = previousTrace;
    }
  });

  async function settledTurn(threadId: string, turnId: string) {
    const turns = await eventually(
      () => gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(threadId))),
      (rows) => rows.some((t) => t.id === turnId && ["completed", "failed"].includes(t.status)),
      20_000,
    );

    expect(turns.find((t) => t.id === turnId)?.status).toBe("completed");
    const { items } = await gw.runtime.runPromise(GatewayStore.use((s) => s.snapshot(threadId)));
    const answer = items.findLast((i) => i.turnId === turnId && i.item?.content.case === "agentMessage");

    return answer?.item?.content.case === "agentMessage" ? answer.item.content.value.text : "";
  }

  const ask = async (threadId: string) => {
    const turn = (
      await gw.api.sendMessage({ threadId, text: "REPORT_THREAD_CWD", clientRequestId: Bun.randomUUIDv7() })
    ).turn!;

    return JSON.parse(await settledTurn(threadId, turn.id)) as { cwd: string };
  };

  async function changeAgent(threadId: string, provider: Provider, text: string) {
    const source = (await gw.api.getThread({ threadId })).thread!;

    const { turn } = await gw.api.switchThreadProvider({
      message: { threadId, text, clientRequestId: Bun.randomUUIDv7() },
      expectedProvider: source.provider,
      expectedProviderProfileId: source.providerProfileId,
      expectedProviderThreadId: source.providerThreadId,
      expectedProviderBindingId: source.providerBindingId,
      provider,
      providerProfileId: "native",
    });

    return { id: turn!.id, answer: await settledTurn(threadId, turn!.id) };
  }

  function writeRollout(worker: Awaited<ReturnType<typeof startWorker>>, session: string, cwd: string) {
    // A real rollout next to the fixture's own session record, as Codex writes it.
    const codexHome = [worker.home, join(worker.data, "codex-home")].find((h) =>
      existsSync(join(h, "sessions", `${session}.json`)),
    )!;

    const day = join(codexHome, "sessions", "2026", "11", "28");
    mkdirSync(day, { recursive: true });
    const rollout = `${JSON.stringify({ type: "session_meta", payload: { id: session, cwd, model_provider: "openai" } })}\n`;
    writeFileSync(join(day, `rollout-2026-11-28T10-00-00-${session}.jsonl`), rollout);
  }

  const finished = (id: string) =>
    eventually(
      () => gw.api.getThreadTransfer({ id }),
      (t) => t.state === "done" || t.state === "aborted",
      60_000,
    );

  async function waitForCleanup(id: string) {
    const [row] = await eventually(
      () =>
        sql((q) => q<{ cleanup_pending: boolean }>`SELECT cleanup_pending FROM thread_transfers WHERE id=${id}::uuid`),
      ([move]) => move?.cleanup_pending === false,
      20_000,
    );

    expect(row?.cleanup_pending).toBe(false);
  }

  async function rejectStaleReceipt(threadId: string, expectedHead: string, sourceBinding: string) {
    const connection = gw.core.link.connections.get(b.workerId)!;
    const send = connection.sendCommand.bind(connection);

    const delivery = spyOn(connection, "sendCommand").mockImplementation(async (...args) => {
      const reply = await send(...args);
      const [command] = args;

      if (command.case === "threadTransfer" && command.value.action?.case === "apply" && reply.threadTransfer)
        for (const session of reply.threadTransfer.adopted) session.providerBindingId = sourceBinding;

      return reply;
    });

    try {
      const move = await gw.api.startThreadTransfer({
        threadId,
        workerId: b.workerId,
        workspaceId: workspaceB.id,
        expectedHead,
      });

      expect(await finished(move.id)).toMatchObject({
        state: "aborted",
        error: "The target worker did not confirm each provider session. Update it and retry the move.",
      });
      expect(await thread(threadId)).toMatchObject({
        worker_id: a.workerId,
        provider_binding_id: sourceBinding,
        transfer_pending_id: null,
      });
      await waitForCleanup(move.id);
    } finally {
      delivery.mockRestore();
    }
  }

  test("moves the session and every kind of change, and a failed move rolls back", async () => {
    const created = (
      await gw.api.createThread({
        projectId: project.id,
        workspaceId: workspaceA.id,
        provider: Provider.CLAUDE,
        workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
        permissionMode: PermissionMode.FULL_AUTO,
        baseRef: "main",
      })
    ).thread!;

    const decision = "Keep the lunar archive in the west wing.";

    const { turn } = await gw.api.sendMessage({
      threadId: created.id,
      text: decision,
      clientRequestId: Bun.randomUUIDv7(),
    });

    await settledTurn(created.id, turn!.id);
    const firstClaude = (await thread(created.id)).provider_thread_id;
    const switched = await changeAgent(created.id, Provider.CODEX, "REPORT_THREAD_CWD");
    const first = JSON.parse(switched.answer) as { cwd: string };
    const source = await thread(created.id);
    expect(first.cwd).toBe(source.cwd!);
    expect(source.provider_binding_id).toBe(switched.id);
    const session = source.provider_thread_id!;

    writeRollout(a, session, first.cwd);

    const cwd = source.cwd!;
    const unpushed = commit(cwd, "local.txt", "not pushed\n");
    writeFileSync(join(cwd, "app.txt"), "one\nstaged\n");
    git(cwd, "add", "app.txt");
    writeFileSync(join(cwd, "app.txt"), "one\nstaged\nunstaged\n");
    mkdirSync(join(cwd, "notes"));
    writeFileSync(join(cwd, "notes", "new.md"), "new file\n");
    writeFileSync(join(cwd, ".env"), "TOKEN=local\n");

    const preview = await gw.api.previewThreadTransfer({ threadId: created.id, workerId: b.workerId });
    expect(preview.blocked).toBe("");
    expect(preview.workspaceIds).toEqual(expect.arrayContaining([workspaceB.id, plainB.id]));
    expect(preview.unpushedCommits).toBe(1);
    expect(preview.localFiles.map((f) => [f.path, f.secret])).toEqual([[".env", true]]);
    expect(preview.head).toBe(unpushed);

    const refused = await failure(
      gw.api.startThreadTransfer({
        threadId: created.id,
        workerId: b.workerId,
        workspaceId: workspaceB.id,
        localFiles: [".env"],
        expectedHead: preview.head,
      }),
    );

    expect(refused).toContain("Confirm the local files that can contain secrets");

    // The plain folder on the target is not a repository: the move fails after the freeze and rolls back.
    const failed = await gw.api.startThreadTransfer({
      threadId: created.id,
      workerId: b.workerId,
      workspaceId: plainB.id,
      expectedHead: preview.head,
    });

    const rolledBack = await finished(failed.id);
    expect(rolledBack).toMatchObject({ state: "aborted", error: "The target workspace is not a Git repository." });
    expect(await thread(created.id)).toMatchObject({
      worker_id: a.workerId,
      cwd,
      provider_binding_id: switched.id,
      transfer_pending_id: null,
    });
    expect((await ask(created.id)).cwd).toBe(cwd);

    await waitForCleanup(failed.id);
    await rejectStaleReceipt(created.id, preview.head, switched.id);

    const started = await gw.api.startThreadTransfer({
      threadId: created.id,
      workerId: b.workerId,
      workspaceId: workspaceB.id,
      localFiles: [".env"],
      confirmedSecrets: [".env"],
      expectedHead: preview.head,
    });

    const moved = await finished(started.id);
    expect(moved).toMatchObject({ state: "done", error: "" });

    const after = await thread(created.id);
    expect(after).toMatchObject({
      worker_id: b.workerId,
      workspace_id: workspaceB.id,
      provider_thread_id: session,
      provider_binding_id: moved.id,
    });
    const target = after.cwd!;
    expect(target).not.toBe(cwd);
    expect(git(target, "rev-parse", "HEAD")).toBe(unpushed);
    expect(git(target, "show", ":app.txt")).toBe("one\nstaged");
    expect(readFileSync(join(target, "app.txt"), "utf8")).toBe("one\nstaged\nunstaged\n");
    expect(readFileSync(join(target, "notes", "new.md"), "utf8")).toBe("new file\n");
    expect(readFileSync(join(target, ".env"), "utf8")).toBe("TOKEN=local\n");

    // The rollout is adopted on the target, and the next turn resumes the same Codex thread in the new folder.
    const adopted = [b.home, join(b.data, "codex-home")].some((home) =>
      readdirSync(join(home, "sessions"), { recursive: true }).some((p) => String(p).endsWith(`-${session}.jsonl`)),
    );

    expect(adopted).toBe(true);
    expect((await ask(created.id)).cwd).toBe(target);

    const notices = await sql(
      (q) => q<{ message: string }>`SELECT payload->'notice'->>'message' AS message FROM thread_events
        WHERE thread_id = ${created.id}::uuid AND payload ? 'notice' AND payload->'notice'->>'code' = 'transferred'`,
    );

    expect(notices.map((n) => n.message)).toEqual(["Moved from Laptop to Office"]);
    // The source keeps its checkout as it was.
    expect(readFileSync(join(cwd, ".env"), "utf8")).toBe("TOKEN=local\n");

    // Only the active Codex session moved. The dormant Claude session cannot resume on this worker.
    const claude = await changeAgent(created.id, Provider.CLAUDE, "Continue the archive plan.");

    const commands = await sql(
      (q) =>
        q<{
          payload: Uint8Array;
        }>`SELECT payload FROM worker_commands WHERE turn_id=${claude.id}::uuid AND kind='prepareThreadProvider'`,
    );

    const { kind } = fromBinary(CommandSchema, commands[0]!.payload);
    expect(kind).toMatchObject({ case: "prepareThreadProvider", value: { reusableProviderThreadId: "" } });
    const freshSession = (await thread(created.id)).provider_thread_id;
    expect(freshSession).toBeTruthy();
    expect(freshSession).not.toBe(firstClaude);
    expect(
      inputRecords(join(dir, "trace.jsonl"))
        .findLast((i) => i.harness === "claude")
        ?.parts.map((p) => p.text)
        .join("\n"),
    ).toContain(decision);

    // Revisit the first worker, whose previous provider generation still exists in its journal.
    const back = await gw.api.startThreadTransfer({
      threadId: created.id,
      workerId: a.workerId,
      workspaceId: workspaceA.id,
      expectedHead: unpushed,
    });

    expect(await finished(back.id)).toMatchObject({ state: "done", error: "" });
    const returned = await thread(created.id);
    expect(returned).toMatchObject({
      worker_id: a.workerId,
      provider_thread_id: freshSession,
      provider_binding_id: back.id,
    });

    const last = await gw.api.sendMessage({
      threadId: created.id,
      text: "Check the archive after the move.",
      clientRequestId: Bun.randomUUIDv7(),
    });

    await settledTurn(created.id, last.turn!.id);
    const trace = join(dir, "trace.jsonl");
    expect(inputRecords(trace).findLast((i) => i.harness === "claude")?.cwd).toBe(returned.cwd!);
    expect(probeRecords(trace).findLast((i) => i.harness === "claude" && i.event === "finish")?.session).toBe(
      freshSession!,
    );
  }, 180_000);

  test("a mixed-version move can return an unswitched native session to its original worker", async () => {
    const legacy = await startWorker(gw, join(dir, "legacy"), "Legacy");

    try {
      const repo = join(dir, "repo-legacy");
      git(dir, "clone", "-q", join(dir, "origin.git"), repo);

      const workspace = (
        await gw.api.createWorkspace({ projectId: project.id, workerId: legacy.workerId, rootPath: repo })
      ).workspace!;

      const { thread: created } = await gw.api.createThread({
        projectId: project.id,
        workspaceId: workspace.id,
        provider: Provider.CODEX,
        workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
        permissionMode: PermissionMode.FULL_AUTO,
        baseRef: "main",
      });

      const threadId = created!.id;
      const { cwd } = await ask(threadId);
      const session = (await thread(threadId)).provider_thread_id!;
      writeRollout(legacy, session, cwd);
      const expectedHead = git(cwd, "rev-parse", "HEAD");

      for (const target of [workspaceB, workspace]) {
        const move = await gw.api.startThreadTransfer({
          threadId,
          workerId: target.workerId,
          workspaceId: target.id,
          expectedHead,
        });

        expect(await finished(move.id)).toMatchObject({ state: "done", error: "" });
        const moved = await thread(threadId);
        expect(moved).toMatchObject({
          worker_id: target.workerId,
          provider_thread_id: session,
          provider_binding_id: null,
        });
        expect((await ask(threadId)).cwd).toBe(moved.cwd!);
      }
    } finally {
      await legacy.close();
    }
  }, 120_000);
});
