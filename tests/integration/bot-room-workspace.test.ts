import { expect, spyOn, test } from "bun:test";
import { ItemDeltaField, PermissionMode, ui } from "@canopy/contracts";
import { pauseStream } from "./fixtures/paused-worker-stream.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { finishGateway, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";

async function setProjects(gw: ScriptedTestGateway, botId: string, projectIds: string[]) {
  const bot = (await gw.api.getBot({ botId })).bot!;
  await gw.api.updateBot({ botId, configuration: bot.configuration, projectScope: { allProjects: false, projectIds } });
}

test("the selected workspace receives the owner's question once and returns only its turn status to the room", async () => {
  const gw = await finishGateway();

  try {
    const qa = await member(gw, "QA");
    const peer = await member(gw, "Design");
    const project = (await gw.api.createProject({ name: "Room workspace" })).project!;
    const design = (await gw.api.createProject({ name: "Design" })).project!;
    await setProjects(gw, qa, [project.id]);
    await setProjects(gw, peer, [design.id]);

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    const room = (
      await gw.api.createBotRoom({
        name: "Release",
        memberBotIds: [qa, peer],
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

    await gw.api.postBotRoomMessage({
      ...base,
      text,
      workspaceId: workspace.id,
      recipientBotIds: [qa, peer],
      clientRequestId: Bun.randomUUIDv7(),
    });
    const peerAssignment = await waitForTurn(gw, peer);
    expect(peerAssignment.tools.some((t) => t.name === tool)).toBe(false);
    expect(
      (await gw.worker.callTool({ botId: peer, threadId: peer, turnId: peerAssignment.turnId, tool, args: {} }))
        .isError,
    ).toBe(true);
    gw.worker.finish(peer, peerAssignment.turnId, "I can review the conversation.");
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
    expect(blockedTool.content).toContain("unavailable for the current group assignment");

    const active = await roomView(
      gw,
      room.id,
      (v) => v.assignments.find((a) => a.id === assignment.turnId)?.activity === ui.BotRoomActivity.WORKSPACE_THREAD,
    );

    const discussionId = active.assignments.find((a) => a.id === assignment.turnId)!.discussionId;
    expect(active.discussions.find((d) => d.id === discussionId)?.activeWorkspaceBotId).toBe(qa);
    const readActivity = () => gw.api.getBotRoomActivity({ roomId: room.id });
    const workspaceThreadBots = { [discussionId]: qa };
    const activeStatus = await readActivity();
    expect(activeStatus.running[assignment.turnId]).toBe(ui.BotRoomActivity.WORKSPACE_THREAD);
    expect(activeStatus.workspaceThreadBots).toEqual(workspaceThreadBots);

    gw.worker.emit(qa, assignment.turnId, {
      case: "itemDelta",
      value: { itemId: "workspace-reply", field: ItemDeltaField.TEXT, chunk: "The workspace request" },
    });
    const writing = await eventually(readActivity, (a) => a.running[assignment.turnId] === ui.BotRoomActivity.WRITING);
    expect(writing.running[assignment.turnId]).toBe(ui.BotRoomActivity.WRITING);
    expect(writing.workspaceThreadBots).toEqual(workspaceThreadBots);

    gw.worker.finish(qa, assignment.turnId, "The workspace request was accepted.");
    await roomView(
      gw,
      room.id,
      (v) =>
        v.entries.some((e) => e.text === "The workspace request was accepted.") &&
        v.entries.some((e) => e.text === "I can review the conversation."),
    );
    const afterReply = await readActivity();
    expect(afterReply.running[assignment.turnId]).toBeUndefined();
    expect(afterReply.workspaceThreadBots).toEqual(workspaceThreadBots);

    const running = await eventually(
      () => gw.api.getThread({ threadId }),
      (v) => v.thread?.status === "running",
    );

    expect(running.thread?.status).toBe("running");
    await gw.api.controlBotRoom({
      roomId: room.id,
      expectedEpoch: room.epoch,
      discussionId,
      action: "close_collection",
      clientRequestId: Bun.randomUUIDv7(),
    });
    await gw.api.postBotRoomMessage({
      roomId: room.id,
      expectedEpoch: room.epoch,
      mode: "note",
      text: "A newer note",
      clientRequestId: Bun.randomUUIDv7(),
    });
    const latest = await gw.api.getBotRoom({ roomId: room.id, limit: 1 });
    expect(latest.entries.map((entry) => entry.text)).toEqual(["A newer note"]);
    const closedDiscussion = latest.discussions.find((d) => d.id === discussionId);
    expect(closedDiscussion?.status).toBe("completed");
    expect(closedDiscussion?.activeWorkspaceBotId).toBe(qa);
    expect((await readActivity()).workspaceThreadBots).toEqual(workspaceThreadBots);

    const secretOutput = `Private execution details ${Bun.randomUUIDv7()}`;
    gw.worker.finish(threadId, target.turnId, secretOutput);
    const view = await roomView(gw, room.id, (v) => v.entries.some((e) => e.kind === "workspace_report"));
    const reports = view.entries.filter((e) => e.kind === "workspace_report");
    expect(reports).toHaveLength(1);
    expect(reports[0]?.text).toContain(threadId);
    expect(reports[0]?.text).toContain("completed");
    expect(view.entries.map((e) => e.text).join("\n")).not.toContain(secretOutput);
    expect(view.discussions.find((d) => d.id === discussionId)?.activeWorkspaceBotId).toBe("");
    expect((await readActivity()).workspaceThreadBots).toEqual({});
  } finally {
    await gw.close();
  }
}, 30_000);

test.each(["reset", "revoke project"])(
  "%s fences a queued workspace turn at worker delivery",
  async (change) => {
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
          name: "Review",
          memberBotIds: [qa],
          clientRequestId: Bun.randomUUIDv7(),
        })
      ).room!;

      const target = { roomId: room.id, expectedEpoch: room.epoch };

      const posted = await gw.api.postBotRoomMessage({
        ...target,
        mode: "opinions",
        recipientBotIds: [qa],
        text: "Read this checkout for the release group.",
        workspaceId: workspace.id,
        clientRequestId: Bun.randomUUIDv7(),
      });

      const discussionId = posted.discussions[0]!.id;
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
      const readActivity = () => gw.api.getBotRoomActivity({ roomId: room.id });
      expect((await readActivity()).workspaceThreadBots).toEqual({ [discussionId]: qa });

      if (change === "reset") {
        const reset = await gw.api.controlBotRoom({ ...target, action: "reset", clientRequestId: Bun.randomUUIDv7() });
        expect(reset.room?.epoch).toBe(room.epoch + 1);
      } else {
        await setProjects(gw, qa, []);
      }

      const invalidated = await readActivity();
      expect(invalidated.workspaceThreadBots).toEqual({});
      expect(invalidated.running[assignment.turnId]).not.toBe(ui.BotRoomActivity.WORKSPACE_THREAD);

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
      expect(view.discussions.find((d) => d.id === discussionId)?.activeWorkspaceBotId).toBe("");
      expect(view.entries.filter((e) => e.kind === "workspace_report")).toHaveLength(0);
    } finally {
      barrier.mockRestore();
      await hold?.release();
      await gw.close();
    }
  },
  30_000,
);
