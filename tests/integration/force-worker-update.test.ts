import { describe, expect, test } from "bun:test";
import { isMessage } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  type InterruptTurn,
  InterruptTurnSchema,
  PermissionMode,
  Provider,
  TurnEndSource,
  TurnOutcome,
} from "@canopy/contracts";
import { WORKER_UPDATE_CONTINUATION } from "@canopy/domain";
import { GatewayStore } from "@canopy/gateway/store";
import { SqlClient } from "effect/sql";
import { eventually } from "./support/gateway.ts";
import { updateCenterFixture, workerCommand } from "./support/update-center.ts";

const fixture = updateCenterFixture();

async function busyWorker() {
  const f = await fixture();
  const { api, runtime, worker, workerId } = f.gateway;
  worker.holdTurns = true;
  const projectId = (await api.createProject({ name: "Worker restart" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo/update" })).workspace!.id;
  const turns = (threadId: string) => runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)));

  async function running(threadId: string) {
    const [turn] = await eventually(
      () => turns(threadId),
      (rows) => rows[0]?.status === "running",
    );

    expect(turn?.status).toBe("running");

    return turn!;
  }

  async function start(initialMessage: string) {
    const { thread } = await api.createThread({
      projectId,
      workspaceId,
      provider: Provider.CODEX,
      permissionMode: PermissionMode.ASK,
      model: "gpt-5.5",
      effort: "high",
      initialMessage,
    });

    return running(thread!.id);
  }

  // Acknowledge now, but keep the provider running until the test releases its finish event.
  const interrupts = new Map<string, InterruptTurn>();
  worker.handlers.set("interruptTurn", (command, reply, commandId) => {
    if (!isMessage(command, InterruptTurnSchema) || !commandId) return reply(false);
    interrupts.set(commandId, command);
    reply(true);
  });

  const outbox = () =>
    runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ id: string; status: string }>`SELECT id, status FROM worker_commands WHERE kind='interruptTurn'`,
      ),
    );

  async function finishInterrupts(...turnIds: string[]) {
    const delivered = await eventually(
      outbox,
      (rows) => rows.length >= turnIds.length && rows.every((row) => row.status === "completed"),
    );

    expect(delivered.map((row) => row.status)).toEqual(turnIds.map(() => "completed"));
    expect(delivered.map((row) => interrupts.get(row.id)?.turnId).sort()).toEqual(turnIds.sort());

    for (const { threadId, turnId } of interrupts.values()) {
      worker.emit(threadId, turnId, {
        case: "turnFinished",
        value: { outcome: TurnOutcome.INTERRUPTED, source: TurnEndSource.USER },
      });

      const rows = await eventually(
        () => turns(threadId),
        (current) => current[0]?.status === "interrupted",
      );

      expect(rows).toMatchObject([{ id: turnId, status: "interrupted", interrupt_source: "user" }]);
    }
  }

  return { ...f, projectId, start, running, turns, outbox, finishInterrupts };
}

async function waitingUpdate(f: Awaited<ReturnType<typeof busyWorker>>) {
  const { api, core, workerId } = f.gateway;
  const command = await workerCommand(f);
  expect(command.version).toBe("2.0.0");
  const row = async () => (await api.getUpdates({})).workers.find((worker) => worker.workerId === workerId)!;
  expect((await row()).forceUpdateCommandId).toBe("");

  const report = (state: string) =>
    f.client.report({ workerId, commandId: command.id, state, version: command.version }, { headers: f.headers });

  await report("waiting_idle");
  const waiting = await row();
  expect(waiting).toMatchObject({ state: "waiting_idle", version: "1.0.0", forceUpdateCommandId: command.id });

  const request = {
    action: "force_worker",
    workerId,
    workerUpdateCommandId: waiting.forceUpdateCommandId,
    confirmRestart: true,
  };

  async function confirmVersion() {
    await f.client.check({ ...f.hello, version: command.version }, { headers: f.headers });
    await core.updateCenter.tick();
  }

  return { request, row, report, confirmVersion };
}

describe("forcing a waiting binary update through SQLite and worker gRPC", () => {
  test("Update all interrupts the user turn and its subagent once and resumes only the user after version confirmation", async () => {
    const f = await busyWorker();
    const { api, core, worker } = f.gateway;
    const parent = await f.start("Review the changes");

    const spawned = await worker.callTool({
      threadId: parent.thread_id,
      turnId: parent.id,
      tool: "spawn_thread",
      args: { title: "Reviewer", prompt: "Check the diff", notify: true },
    });

    expect(spawned.isError).toBe(false);

    const child = (await api.listThreads({ projectId: f.projectId })).threads.find(
      (t) => t.parentThreadId === parent.thread_id,
    )!;

    const delegated = await f.running(child.id);
    expect(delegated.trigger).toBe("agent_bus");

    const { run } = await api.manageUpdates({ action: "canopy_update_all" });
    expect(run?.state).toBe("running");
    const update = await waitingUpdate(f);
    expect(
      await api.manageUpdates({ ...update.request, confirmRestart: false }).catch(ConnectError.from),
    ).toMatchObject({
      code: Code.InvalidArgument,
    });
    expect(
      await api
        .manageUpdates({ ...update.request, workerUpdateCommandId: crypto.randomUUID() })
        .catch(ConnectError.from),
    ).toMatchObject({ code: Code.FailedPrecondition });
    expect(await f.outbox()).toHaveLength(0);

    const forced = await api.manageUpdates(update.request);
    expect(forced.run).toMatchObject({ id: run!.id, state: "running" });
    expect((await update.row()).forceUpdateCommandId).toBe("");
    expect(await api.manageUpdates(update.request).catch(ConnectError.from)).toMatchObject({
      code: Code.FailedPrecondition,
    });
    await f.finishInterrupts(parent.id, delegated.id);

    await update.report("succeeded");
    await core.updateCenter.tick();
    expect(await f.turns(parent.thread_id)).toHaveLength(1);
    await update.confirmVersion();

    const rows = await eventually(
      () => f.turns(parent.thread_id),
      (current) => current[1]?.status === "running",
    );

    expect(rows[1]).toMatchObject({
      status: "running",
      trigger: "recovery",
      resumes_turn_id: parent.id,
      resume_reason: "worker_update",
      provider_session_id: parent.provider_session_id,
    });
    expect(worker.started.get(rows[1]!.id)).toMatchObject({ text: WORKER_UPDATE_CONTINUATION, authorUserId: "" });
    expect(worker.turnSettings.get(rows[1]!.id)).toEqual({ model: "gpt-5.5", effort: "high" });

    await core.updateCenter.tick();
    expect((await api.getUpdates({})).run).toMatchObject({ id: run!.id, state: "succeeded" });
    expect(await f.turns(parent.thread_id)).toHaveLength(2);
    expect(await f.turns(child.id)).toHaveLength(1);
    expect(await f.outbox()).toHaveLength(2);
  }, 20_000);

  test("new user work and Stop suppress recovery, but a stale targeted Stop cannot cancel it", async () => {
    const f = await busyWorker();
    const { api } = f.gateway;
    const superseded = await f.start("Review the design");
    const stopped = await f.start("Check the API");
    const eligible = await f.start("Review the tests");
    const update = await waitingUpdate(f);
    await api.manageUpdates(update.request);
    await f.finishInterrupts(superseded.id, stopped.id, eligible.id);
    const { turn } = await api.sendMessage({ threadId: superseded.thread_id, text: "Review only the comments" });
    await api.interruptThread({ threadId: stopped.thread_id });
    await api.interruptThread({ threadId: eligible.thread_id, expectedTurnId: stopped.id });
    await update.report("succeeded");
    await update.confirmVersion();

    const rows = await eventually(
      () => f.turns(eligible.thread_id),
      (current) => current[1]?.status === "running",
    );

    expect(rows[1]).toMatchObject({ status: "running", trigger: "recovery", resumes_turn_id: eligible.id });
    expect((await f.turns(superseded.thread_id)).map((row) => row.id)).toEqual([superseded.id, turn!.id]);
    expect(await f.turns(stopped.thread_id)).toHaveLength(1);

    // The RPC commits its worker command before returning, even if delivery is still pending.
    const before = await f.outbox();
    await api.interruptThread({ threadId: eligible.thread_id, expectedTurnId: eligible.id });
    expect(await f.outbox()).toHaveLength(before.length);
    const recovery = rows[1]!;
    await api.interruptThread({ threadId: eligible.thread_id, expectedTurnId: recovery.id });
    expect(
      await eventually(
        async () => f.gateway.worker.commands.some((c) => c.case === "interruptTurn" && c.value.turnId === recovery.id),
        Boolean,
      ),
    ).toBe(true);
  }, 20_000);

  test("a late success after a failed update cannot resume the interrupted turn", async () => {
    const f = await busyWorker();
    const { api, core } = f.gateway;
    const source = await f.start("Review the diff");
    const update = await waitingUpdate(f);
    await api.manageUpdates(update.request);
    await f.finishInterrupts(source.id);
    await update.report("failed");
    await update.report("succeeded");
    expect((await update.row()).state).toBe("failed");
    await core.updateCenter.tick();
    await update.confirmVersion();
    expect((await f.turns(source.thread_id)).map((row) => row.id)).toEqual([source.id]);
  });

  test.each(["worker", "update"])("losing the %s link invalidates a pending confirmation", async (link) => {
    const f = await busyWorker();
    const { api, core, worker, workerId } = f.gateway;
    const source = await f.start("Review the diff");
    const update = await waitingUpdate(f);

    if (link === "worker") {
      worker.link.close();
      expect(await eventually(async () => !core.online.has(workerId), Boolean)).toBe(true);
    } else core.updates.service.disconnect(workerId);

    expect(await update.row()).toMatchObject({
      state: "waiting_idle",
      connected: link === "worker",
      forceUpdateCommandId: "",
    });
    expect((await f.turns(source.thread_id))[0]?.status).toBe("running");
    expect(await api.manageUpdates(update.request).catch(ConnectError.from)).toMatchObject({
      code: Code.FailedPrecondition,
    });
    expect(await f.outbox()).toHaveLength(0);
  });
});
