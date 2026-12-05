import { expect, spyOn, test } from "bun:test";
import { PermissionMode, ui } from "@canopy/contracts";
import { pauseStream } from "./fixtures/paused-worker-stream.ts";
import { eventually } from "./support/gateway.ts";
import { finishGateway, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";

test("the selected workspace receives the owner's question once and returns only its turn status to the room", async () => {
  const gw = await finishGateway();

  try {
    const qa = await member(gw, "QA");
    const project = (await gw.api.createProject({ name: "Room workspace" })).project!;

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    const room = (
      await gw.api.createBotRoom({
        projectId: project.id,
        name: "Release",
        memberBotIds: [qa],
        clientRequestId: Bun.randomUUIDv7(),
      })
    ).room!;

    const base = { roomId: room.id, expectedEpoch: room.epoch, mode: "opinions", recipientBotIds: [qa] };
    const tool = "delegate_room_thread";
    const text = "Inspect migration results in the selected workspace.";

    const call = (turnId: string) => gw.worker.callTool({ botId: qa, threadId: qa, turnId, tool, args: {} });
    await gw.api.postBotRoomMessage({ ...base, text, clientRequestId: Bun.randomUUIDv7() });
    const privateAssignment = await waitForTurn(gw, qa);
    expect(privateAssignment.tools.some((t) => t.name === tool)).toBe(false);
    expect((await call(privateAssignment.turnId)).isError).toBe(true);
    gw.worker.finish(qa, privateAssignment.turnId, "No workspace was shared.");
    await roomView(gw, room.id, (v) => v.entries.some((e) => e.text === "No workspace was shared."));

    await gw.api.postBotRoomMessage({ ...base, text, workspaceId: workspace.id, clientRequestId: Bun.randomUUIDv7() });
    const assignment = await waitForTurn(gw, qa, 1);
    expect(assignment.tools.some((t) => t.name === tool)).toBe(true);
    gw.worker.holdTurns = true;
    const first = await call(assignment.turnId);
    expect(first.isError ? first.content : "accepted").toBe("accepted");
    expect((await call(assignment.turnId)).isError).toBe(false);

    const starts = () => gw.worker.commands.flatMap((command) => (command.case === "startTurn" ? [command.value] : []));
    const target = await eventually(async () => starts()[0], Boolean);

    if (!target) throw new Error("The delegated turn did not reach its workspace worker.");
    expect(target.input?.text).toContain(text);
    expect(target.permissionMode).toBe(PermissionMode.READ_ONLY);
    expect(target.input?.authorAgentId).toBe(qa);
    expect(target.input?.authorUserId).toBe("");
    expect(starts()).toHaveLength(1);
    const delegated = (target.profiledThread?.thread ?? target.thread)!;
    const threadId = delegated.threadId;
    expect(delegated.enableAgentBus).toBe(false);
    expect(delegated.enableMemory).toBe(false);
    expect(delegated.connectorTools).toHaveLength(0);
    expect(target.habitContext).toBe("");
    const blockedTool = await gw.worker.callTool({ threadId, turnId: target.turnId, tool: "get_goal", args: {} });
    expect(blockedTool.isError).toBe(true);
    expect(blockedTool.content).toContain("room");
    await roomView(
      gw,
      room.id,
      (v) => v.assignments.find((a) => a.id === assignment.turnId)?.activity === ui.BotRoomActivity.WORKSPACE_THREAD,
    );
    gw.worker.finish(qa, assignment.turnId, "The workspace request was accepted.");
    await roomView(gw, room.id, (v) => v.entries.some((e) => e.text === "The workspace request was accepted."));
    const secretOutput = `Private execution details ${Bun.randomUUIDv7()}`;
    gw.worker.finish(threadId, target.turnId, secretOutput);
    const view = await roomView(gw, room.id, (v) => v.entries.some((e) => e.kind === "workspace_report"));
    const reports = view.entries.filter((e) => e.kind === "workspace_report");
    expect(reports).toHaveLength(1);
    expect(reports[0]?.text).toContain(threadId);
    expect(reports[0]?.text).toContain("completed");
    expect(view.entries.map((e) => e.text).join("\n")).not.toContain(secretOutput);
  } finally {
    await gw.close();
  }
}, 30_000);

test("resetting the room while a workspace turn waits in the worker stream cancels that turn before disclosure", async () => {
  const gw = await finishGateway();
  const link = gw.core.link.connections.get(gw.workerId)!;
  const send = link.sendAdmittedCommand.bind(link);
  const marker = link.sendAuthorizedResult.bind(link);
  const queued = Promise.withResolvers<string>();
  let hold: ReturnType<typeof pauseStream> | undefined;

  const barrier = spyOn(link, "sendAdmittedCommand").mockImplementation((kind, timeout, id, authorize) => {
    if (kind.case === "startTurn" && kind.value.input?.authorAgentId && !hold) {
      hold = pauseStream(marker);
      queued.resolve(kind.value.turnId);
    }

    return send(kind, timeout, id, authorize);
  });

  try {
    const qa = await member(gw, "Reviewer");
    const project = (await gw.api.createProject({ name: "Room reset" })).project!;

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    const room = (
      await gw.api.createBotRoom({
        projectId: project.id,
        name: "Review",
        memberBotIds: [qa],
        clientRequestId: Bun.randomUUIDv7(),
      })
    ).room!;

    const target = { roomId: room.id, expectedEpoch: room.epoch };
    await gw.api.postBotRoomMessage({
      ...target,
      mode: "opinions",
      recipientBotIds: [qa],
      text: "Read this checkout for the release group.",
      workspaceId: workspace.id,
      clientRequestId: Bun.randomUUIDv7(),
    });
    const assignment = await waitForTurn(gw, qa);

    const call = gw.worker.callTool({
      botId: qa,
      threadId: qa,
      turnId: assignment.turnId,
      tool: "delegate_room_thread",
      args: {},
    });

    const delegated = await queued.promise;
    await hold!.started;
    const reset = await gw.api.controlBotRoom({ ...target, action: "reset", clientRequestId: Bun.randomUUIDv7() });
    expect(reset.room?.epoch).toBe(room.epoch + 1);
    await hold!.release();
    await call;
    expect(
      await eventually(
        async () => gw.worker.commands.some((c) => c.case === "interruptTurn" && c.value.turnId === delegated),
        Boolean,
      ),
    ).toBe(true);
    expect(gw.worker.commands.filter((c) => c.case === "startTurn" && c.value.turnId === delegated)).toHaveLength(0);
    const view = await gw.api.getBotRoom({ roomId: room.id });
    expect(view.entries.filter((e) => e.kind === "workspace_report")).toHaveLength(0);
  } finally {
    barrier.mockRestore();
    await hold?.release();
    await gw.close();
  }
}, 30_000);
