import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PermissionMode, Provider, ui, type AgentToolResult } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { AgentBusStore, GatewayStore } from "@canopy/gateway/store";
import { Effect } from "effect";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import {
  eventually,
  SCRIPTED_MODELS,
  startTestGateway,
  type ScriptedWorker,
  type TestGateway,
} from "./support/gateway.ts";

const target = {
  project: "Release operations",
  worker: "Build studio",
  workspace: "Release checkout",
};

const targetPath = "/studio/release";

const claudeCatalog = {
  provider: Provider.CLAUDE,
  profileId: "native",
  models: [{ id: "opus", displayName: "Opus", isDefault: true, efforts: ["low", "high"] }],
};

let gw: TestGateway;
let studio: ScriptedWorker;
let studioId: string;
let sourceProjectId: string;
let sourceWorkspaceId: string;
let targetWorkspace: ui.Workspace;
let laptopReleaseWorkspace: ui.Workspace;

function result<T>(reply: AgentToolResult): T {
  expect(reply.isError).toBe(false);

  // SAFETY: A successful tool response contains the JSON result from the gateway for the tool under test.
  return JSON.parse(reply.resultJson) as T;
}

function createCaller(title: string) {
  return gw.api.createThread({
    projectId: sourceProjectId,
    workspaceId: sourceWorkspaceId,
    title,
    provider: Provider.CODEX,
    permissionMode: PermissionMode.ASK,
  });
}

const turnsOf = (threadId: string) => gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)));

async function waitForTurn(threadId: string, turnId: string, status: "running" | "completed") {
  const turns = await eventually(
    () => turnsOf(threadId),
    (rows) => rows.some((turn) => turn.id === turnId && turn.status === status),
  );

  expect(turns.find((turn) => turn.id === turnId)?.status).toBe(status);
}

test("the starter can wait across workers for a message and then the independent thread's result", async () => {
  const gateway = await startScriptedSqliteTestGateway();
  const { api, worker, runtime } = gateway;

  try {
    const added = await gateway.addWorker("Build host", ["/build"]);
    const builder = await gateway.connect(added.workerId, added.credential);
    worker.holdTurns = true;
    builder.holdTurns = true;
    const projectId = (await api.createProject({ name: "Planning" })).project!.id;

    const workspaceId = (await api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo" }))
      .workspace!.id;

    const buildProject = (await api.createProject({ name: "Release" })).project!.id;

    const build = (await api.createWorkspace({ projectId: buildProject, workerId: added.workerId, rootPath: "/build" }))
      .workspace!;

    const caller = (
      await api.createThread({ projectId, workspaceId, provider: Provider.CODEX, initialMessage: "Check the build" })
    ).thread!;

    const turns = (id: string) => runtime.runPromise(GatewayStore.use((store) => store.turnsOf(id)));

    const [active] = await eventually(
      () => turns(caller.id),
      (rows) => rows[0]?.status === "running",
    );

    expect(active?.status).toBe("running");
    const source = { threadId: caller.id, turnId: active!.id };

    const started = result<{ thread_id: string; turn_id: string }>(
      await worker.callTool({
        ...source,
        tool: "start_thread",
        args: { workspace: build.id, title: "Build check", prompt: "Check the build" },
      }),
    );

    const id = started.thread_id;

    const [running] = await eventually(
      () => turns(id),
      (rows) => rows[0]?.status === "running",
    );

    expect(running).toMatchObject({ id: started.turn_id, status: "running" });

    const waitFor = async (respond: () => void | Promise<void>) => {
      const callId = Bun.randomUUIDv7();

      const waiting = worker.callTool({
        ...source,
        callId,
        tool: "wait_threads",
        args: { thread_ids: [id], timeout_seconds: 10 },
      });

      try {
        const call = await eventually(
          () => runtime.runPromise(AgentBusStore.use((store) => store.storedCall(callId))),
          (row) => row !== undefined,
        );

        expect(call?.status).toBe("requested");
        await respond();
      } catch (error) {
        await waiting;
        throw error;
      }

      return result(await waiting);
    };

    const update = await waitFor(async () => {
      result(
        await builder.callTool({
          threadId: id,
          turnId: started.turn_id,
          tool: "send_message",
          args: { thread_id: caller.id, prompt: "Use the release branch", notify: false, delivery: "steer" },
        }),
      );
    });

    expect(update).toMatchObject({
      done: false,
      messages: [{ thread_id: id, text: "Use the release branch" }],
    });

    const completed = await waitFor(() => {
      builder.finish(id, started.turn_id, "Build verified");
    });

    expect(completed).toMatchObject({
      done: true,
      messages: [],
      threads: [
        {
          thread_id: id,
          settled: true,
          last_turn: { turn_id: started.turn_id, status: "completed" },
          last_message: "Build verified",
        },
      ],
    });

    const followUp = result<{ turn_id: string }>(
      await worker.callTool({
        ...source,
        tool: "send_message",
        args: { thread_id: id, prompt: "Check the artifact", notify: false },
      }),
    );

    const next = await waitFor(async () => {
      const rows = await eventually(
        () => turns(id),
        (rows) => rows[1]?.status === "running",
      );

      expect(rows[1]).toMatchObject({ id: followUp.turn_id, status: "running" });
      builder.finish(id, followUp.turn_id, "Artifact verified");
    });

    expect(next).toMatchObject({
      done: true,
      threads: [{ last_turn: { turn_id: followUp.turn_id }, last_message: "Artifact verified" }],
    });
    expect(worker.steered.size).toBe(0);
    worker.finish(caller.id, active!.id);

    const finished = await eventually(
      () => turns(caller.id),
      (rows) => rows[0]?.status === "completed",
    );

    expect(finished.map((row) => row.status)).toEqual(["completed", "cancelled"]);
  } finally {
    await gateway.close();
  }
}, 30_000);

test("detaching a running thread protects it from source archival until the owner reattaches it", async () => {
  const gateway = await startScriptedSqliteTestGateway();
  const { api, worker, runtime } = gateway;

  try {
    const projectId = (await api.createProject({ name: "Planning" })).project!.id;

    const workspaceId = (await api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo" }))
      .workspace!.id;

    const source = (await api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!;
    worker.holdTurns = true;

    const started = result<{ thread_id: string; turn_id: string }>(
      await worker.callTool({
        threadId: source.id,
        tool: "start_thread",
        args: { workspace: workspaceId, title: "Build check", prompt: "Check the build", notify: false },
      }),
    );

    const threadId = started.thread_id;
    const turns = () => runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)));
    const running = await eventually(turns, (rows) => rows[0]?.status === "running");
    expect(running[0]?.id).toBe(started.turn_id);
    expect(running[0]?.status).toBe("running");

    await expect(api.updateThread({ threadId: source.id, detachedFromSource: true })).rejects.toThrow(
      "Only independent automatic threads",
    );
    await api.updateThread({ threadId, detachedFromSource: true });
    await api.setThreadArchived({ threadId: source.id, archived: true });
    const listed = (await api.listThreads({})).threads.find((t) => t.id === threadId);
    expect(listed).toMatchObject({
      startedByThreadId: source.id,
      startedAutomatically: true,
      detachedFromSource: true,
      status: "running",
    });
    expect((await turns())[0]?.status).toBe("running");

    await api.setThreadArchived({ threadId: source.id, archived: false });
    await api.updateThread({ threadId, detachedFromSource: false });
    await api.setThreadArchived({ threadId: source.id, archived: true });
    expect((await api.getThread({ threadId })).thread).toMatchObject({
      detachedFromSource: false,
      status: "archived",
      archivedByThreadId: source.id,
    });
  } finally {
    await gateway.close();
  }
}, 30_000);

describe.skipIf(!dockerAvailable)("agent starts independent threads (gateway + scripted workers)", () => {
  beforeAll(async () => {
    gw = await startTestGateway();
    const added = await gw.addWorker(target.worker, ["/studio"]);
    studioId = added.workerId;
    studio = await gw.connect(studioId, added.credential, undefined, {
      claude: true,
      models: [...SCRIPTED_MODELS, claudeCatalog],
    });
    await eventually(
      () => gw.api.getOverview({}),
      (overview) =>
        overview.workers.some(
          (worker) =>
            worker.id === studioId &&
            worker.appliedVersion > 0n &&
            worker.providerInstances.some((instance) => instance.harness === Provider.CLAUDE && instance.available),
        ),
    );
    await eventually(
      () => gw.api.listModels({}),
      (response) => response.workers.some((worker) => worker.workerId === studioId && worker.configVersion > 0n),
    );

    sourceProjectId = (await gw.api.createProject({ name: "Planning" })).project!.id;
    sourceWorkspaceId = (
      await gw.api.createWorkspace({
        projectId: sourceProjectId,
        workerId: gw.workerId,
        rootPath: "/repo/planning",
        label: "Planning checkout",
      })
    ).workspace!.id;
    const projectId = (await gw.api.createProject({ name: target.project })).project!.id;
    laptopReleaseWorkspace = (
      await gw.api.createWorkspace({
        projectId,
        workerId: gw.workerId,
        rootPath: "/repo/release",
        label: target.workspace,
      })
    ).workspace!;
    await gw.api.createWorkspace({
      projectId,
      workerId: studioId,
      rootPath: "/studio/sandbox",
      label: "Sandbox checkout",
    });
    targetWorkspace = (
      await gw.api.createWorkspace({
        projectId,
        workerId: studioId,
        rootPath: targetPath,
        label: target.workspace,
      })
    ).workspace!;
  }, 60_000);

  afterAll(async () => {
    await gw?.close();
  });

  test("lists the chosen project's destinations and worker's models, and refuses an ambiguous workspace name", async () => {
    const caller = (await createCaller("Catalog reader")).thread!;
    const list = { threadId: caller.id, tool: "list_agents" };
    const project = result(await gw.worker.callTool({ ...list, args: { project: target.project } }));

    expect(project).toMatchObject({
      projects: [
        {
          project_id: targetWorkspace.projectId,
          name: target.project,
          workspaces: expect.arrayContaining([
            expect.objectContaining({
              workspace_id: laptopReleaseWorkspace.id,
              worker_id: gw.workerId,
              name: target.workspace,
            }),
            expect.objectContaining({
              workspace_id: targetWorkspace.id,
              worker_id: studioId,
              name: target.workspace,
              path: targetPath,
            }),
          ]),
        },
      ],
    });

    const filtered = result(
      await gw.worker.callTool({ ...list, args: { project: target.project, worker: target.worker } }),
    );

    expect(filtered).toMatchObject({
      workers: [{ worker_id: studioId, name: target.worker, online: true }],
      agents: expect.arrayContaining([
        expect.objectContaining({
          provider: "claude/native",
          models: [{ id: "opus", name: "Opus", efforts: ["low", "high"], default: true }],
        }),
      ]),
    });

    const refused = await gw.worker.callTool({
      threadId: caller.id,
      tool: "start_thread",
      args: { project: target.project, workspace: target.workspace, title: "Ambiguous release", prompt: "Review." },
    });

    expect(refused.isError).toBe(true);
    expect(refused.content).toContain("Multiple destinations match");
    expect(refused.content).toContain(laptopReleaseWorkspace.id);
    expect(refused.content).toContain(targetWorkspace.id);
  }, 30_000);

  test("reports and replays an independent start, then archives and restores only the active branches", async () => {
    const caller = (await createCaller("Release coordinator")).thread!;

    const ready = await eventually(
      () => gw.api.getThread({ threadId: caller.id }),
      (response) => response.thread?.status === "idle",
    );

    expect(ready.thread?.status).toBe("idle");
    const title = "Release checklist";
    const prompt = "Draft the checklist for the November release.";
    const instructions = "Use the release runbook.";

    const call = {
      threadId: caller.id,
      tool: "start_thread",
      callId: Bun.randomUUIDv7(),
      args: {
        ...target,
        title,
        prompt,
        instructions,
        provider: "claude/native",
        model: "opus",
        effort: "high",
      },
    };

    const started = result<{ thread_id: string; turn_id: string }>(await gw.worker.callTool(call));

    expect(started).toMatchObject({
      project_id: targetWorkspace.projectId,
      workspace_id: targetWorkspace.id,
      worker_id: studioId,
      provider: "claude/native",
      model: "opus",
    });
    const threadId = started.thread_id;
    const created = await studio.createdThread(threadId);

    expect(created).toMatchObject({
      depth: 0,
      cwd: targetPath,
      provider: Provider.CLAUDE,
      model: "opus",
    });
    expect(created?.instructions).toContain(instructions);

    await waitForTurn(threadId, started.turn_id, "completed");
    expect(studio.started.get(started.turn_id)?.text).toContain(prompt);
    expect(studio.turnSettings.get(started.turn_id)).toEqual({ model: "opus", effort: "high" });
    expect(gw.worker.created.some((thread) => thread.threadId === threadId)).toBe(false);

    const reports = await eventually(
      () => turnsOf(caller.id),
      (rows) => rows[0]?.status === "completed",
    );

    expect(reports).toMatchObject([{ trigger: "agent_bus", status: "completed" }]);
    expect(gw.worker.started.get(reports[0]!.id)?.text).toContain(
      `"${title}" (thread_id: ${threadId}) finished a turn: completed`,
    );

    const replayed = result(await gw.worker.callTool(call));
    expect(replayed).toEqual(started);
    const threads = (await gw.api.listThreads({ includeArchived: true })).threads;
    expect(threads.filter((thread) => thread.title === title)).toMatchObject([
      {
        id: threadId,
        kind: ui.ThreadKind.MAIN,
        startedByThreadId: caller.id,
        parentThreadId: "",
        rootThreadId: threadId,
        projectId: targetWorkspace.projectId,
        workspaceId: targetWorkspace.id,
        workerId: studioId,
        cwd: targetPath,
      },
    ]);
    expect((await turnsOf(threadId)).map((turn) => turn.id)).toEqual([started.turn_id]);

    const start = async (title: string) => {
      const task = result<{ thread_id: string; turn_id: string }>(
        await studio.callTool({
          threadId,
          tool: "start_thread",
          args: { title, prompt: "Check the build.", notify: false, workspace: sourceWorkspaceId },
        }),
      );

      await waitForTurn(task.thread_id, task.turn_id, "completed");

      return task.thread_id;
    };

    const nested = await start("Check local build");
    const earlier = await start("Already archived");

    const side = (
      await gw.api.createThread({
        projectId: sourceProjectId,
        workspaceId: sourceWorkspaceId,
        parentThreadId: nested,
        provider: Provider.CODEX,
        title: "Build log",
      })
    ).thread!;

    const get = async (id: string) => (await gw.api.getThread({ threadId: id })).thread!;
    expect(
      (
        await eventually(
          () => get(side.id),
          (row) => row.status === "idle",
        )
      ).status,
    ).toBe("idle");
    await gw.api.setThreadArchived({ threadId: earlier, archived: true });
    await gw.api.setThreadArchived({ threadId: caller.id, archived: true });
    expect(await get(threadId)).toMatchObject({
      status: "archived",
      archivedByThreadId: caller.id,
      parentThreadId: "",
    });
    expect(await get(nested)).toMatchObject({ status: "archived", archivedByThreadId: threadId });
    expect(await get(side.id)).toMatchObject({ archivedBy: "cascade", archivedByThreadId: nested });
    await gw.api.setThreadArchived({ threadId: caller.id, archived: false });

    for (const id of [threadId, nested, side.id]) expect((await get(id)).status).toBe("idle");
    expect(await get(earlier)).toMatchObject({ status: "archived", archivedByThreadId: "" });
  }, 30_000);

  test("a thread started by ID respects the active calling turn's permission ceiling", async () => {
    const caller = (await createCaller("Restricted coordinator")).thread!;
    gw.worker.holdTurns = true;
    let turnId = "";

    try {
      const sent = await gw.api.sendMessage({
        threadId: caller.id,
        text: "Inspect the release configuration.",
        permissionMode: PermissionMode.READ_ONLY,
        clientRequestId: Bun.randomUUIDv7(),
      });

      turnId = sent.turn!.id;

      const modes = await eventually(
        async () => gw.worker.turnModes.get(turnId),
        (mode) => mode !== undefined,
      );

      expect(modes).toEqual({ turn: PermissionMode.READ_ONLY, thread: PermissionMode.ASK });
      await waitForTurn(caller.id, turnId, "running");
      const title = "Permissions exceed the active turn";

      const call = {
        threadId: caller.id,
        turnId,
        tool: "start_thread",
        args: {
          project: targetWorkspace.projectId,
          worker: studioId,
          workspace: targetWorkspace.id,
          title,
          prompt: "Inspect the release configuration.",
          notify: false,
        },
      };

      const refused = await gw.worker.callTool({
        ...call,
        args: {
          ...call.args,
          permission_mode: "ask",
        },
      });

      expect(refused.isError).toBe(true);
      expect(refused.content).toContain("read_only");
      const threads = (await gw.api.listThreads({ projectId: targetWorkspace.projectId })).threads;
      expect(threads.some((thread) => thread.title === title)).toBe(false);

      const started = result<{ thread_id: string; turn_id: string }>(
        await gw.worker.callTool({ ...call, args: { ...call.args, title: "Read-only release inspection" } }),
      );

      await waitForTurn(started.thread_id, started.turn_id, "completed");
      expect(studio.turnModes.get(started.turn_id)).toEqual({
        turn: PermissionMode.READ_ONLY,
        thread: PermissionMode.READ_ONLY,
      });
    } finally {
      gw.worker.holdTurns = false;

      if (turnId) {
        if (gw.worker.started.has(turnId)) gw.worker.finish(caller.id, turnId);
        await waitForTurn(caller.id, turnId, "completed");
      }
    }
  }, 30_000);

  test("a project belonging to another owner cannot be selected by ID", async () => {
    const foreign = await gw.runtime.runPromise(
      Effect.gen(function* () {
        const store = yield* GatewayStore;
        const owner = yield* store.ensureUser("other@localhost", "Other owner");

        return yield* store.createProject(owner, "Private release");
      }),
    );

    const caller = (await createCaller("Owner scope check")).thread!;

    const refused = await gw.worker.callTool({
      threadId: caller.id,
      tool: "start_thread",
      args: { project: foreign.id, title: "Private launch", prompt: "Inspect the configuration." },
    });

    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/project.*not found/i);
  }, 30_000);
});
