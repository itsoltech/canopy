import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { toJsonString } from "@bufbuild/protobuf";
import { ItemDeltaField, ItemStatus, PermissionMode, ui } from "@canopy/contracts";
import { BOT_ROOM_REPLIES_CAPABILITY } from "@canopy/domain/release/protocol";
import { workerCapabilities } from "../../apps/worker/src/capabilities.ts";
import { dispatched, finishGateway, holdCheck, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";
import { pauseStream } from "./fixtures/paused-worker-stream.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const { BotRoomActivity } = ui;

async function setProjects(gw: ScriptedTestGateway, botId: string, projectIds: string[]) {
  const bot = (await gw.api.getBot({ botId })).bot!;
  await gw.api.updateBot({ botId, configuration: bot.configuration, projectScope: { allProjects: false, projectIds } });
}

describe("bot room activity, consultation, replies, and workspace delegation", () => {
  let gw: ScriptedTestGateway;
  let seq = 0;
  const botMember = (name: string, files = false) => member(gw, `${name}-${++seq}`, files);

  beforeAll(async () => {
    gw = await finishGateway();
  }, 30_000);
  afterEach(() => {
    gw.worker.handlers.clear();
    gw.worker.holdTurns = false;
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("two running room assignments report separate verified stages without reply text", async () => {
    const accept: (() => void)[] = [];
    gw.worker.handlers.set("runBotTurn", (_value, reply) => {
      accept.push(() => reply(true));
    });

    try {
      const qa = await botMember("QA"),
        docs = await botMember("Docs");

      const { room } = await gw.api.createBotRoom({
        name: "Review",
        memberBotIds: [qa, docs],
        clientRequestId: crypto.randomUUID(),
      });

      const roomId = room!.id;
      await gw.api.postBotRoomMessage({
        roomId,
        expectedEpoch: room!.epoch,
        mode: "opinions",
        recipientBotIds: [qa, docs],
        text: "Is the release ready?",
        clientRequestId: crypto.randomUUID(),
      });

      const stages = (view: ui.BotRoomView) => Object.fromEntries(view.assignments.map((a) => [a.botId, a.activity]));

      // Dispatched but not yet accepted by the worker.
      await roomView(gw, roomId, (v) => {
        const s = stages(v);

        return s[qa] === BotRoomActivity.WAITING_FOR_WORKER && s[docs] === BotRoomActivity.WAITING_FOR_WORKER;
      });

      const turns = await eventually(
        async () => [dispatched(gw, qa)[0], dispatched(gw, docs)[0]],
        (xs) => xs.every(Boolean) && accept.length === 2,
        8_000,
      );

      const [qaTurn, docsTurn] = turns.map((t) => t!.turnId);

      for (const run of accept) run();

      await roomView(gw, roomId, (v) => {
        const s = stages(v);

        return s[qa] === BotRoomActivity.THINKING && s[docs] === BotRoomActivity.THINKING;
      });

      const read = await gw.worker.callTool({
        botId: qa,
        threadId: qa,
        turnId: qaTurn!,
        tool: "read_room_history",
        args: {},
      });

      expect(read.isError).toBe(false);
      const draft = "DraftReply-" + crypto.randomUUID();
      gw.worker.emit(docs, docsTurn!, {
        case: "itemStarted",
        value: {
          item: {
            itemId: "docs-reply",
            status: ItemStatus.IN_PROGRESS,
            content: { case: "agentMessage", value: { text: "", phase: "" } },
          },
        },
      });
      gw.worker.emit(docs, docsTurn!, {
        case: "itemDelta",
        value: { itemId: "docs-reply", field: ItemDeltaField.TEXT, chunk: draft },
      });

      const live = await roomView(gw, roomId, (v) => {
        const s = stages(v);

        return s[qa] === BotRoomActivity.READING_ROOM && s[docs] === BotRoomActivity.WRITING;
      });

      // The stage is the only live signal. Streamed text stays out of the room until it is published.
      expect(toJsonString(ui.BotRoomViewSchema, live)).not.toContain(draft);

      const activity = await gw.api.getBotRoomActivity({ roomId });
      expect(activity.running).toEqual({
        [qaTurn!]: BotRoomActivity.READING_ROOM,
        [docsTurn!]: BotRoomActivity.WRITING,
      });
      expect(activity.lastSequence).toBe(live.entries.at(-1)!.sequence);

      // A newer page consisting only of a note must still show who's working on the preceding request.
      await gw.api.postBotRoomMessage({
        roomId,
        expectedEpoch: room!.epoch,
        mode: "note",
        text: "One more thing",
        clientRequestId: crypto.randomUUID(),
      });
      const latest = await gw.api.getBotRoom({ roomId, limit: 1 });
      expect(latest.entries.map((entry) => entry.text)).toEqual(["One more thing"]);
      expect(stages(latest)).toEqual({ [qa]: BotRoomActivity.READING_ROOM, [docs]: BotRoomActivity.WRITING });

      // Reply text supersedes the earlier read. Once that text ends, the run reads as thinking again.
      gw.worker.emit(qa, qaTurn!, {
        case: "itemDelta",
        value: { itemId: "qa-note", field: ItemDeltaField.TEXT, chunk: "Checking" },
      });
      await roomView(gw, roomId, (v) => stages(v)[qa] === BotRoomActivity.WRITING);
      gw.worker.emit(qa, qaTurn!, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "qa-note",
            status: ItemStatus.COMPLETED,
            content: { case: "agentMessage", value: { text: "Checking", phase: "commentary" } },
          },
        },
      });
      await roomView(gw, roomId, (v) => stages(v)[qa] === BotRoomActivity.THINKING);

      gw.worker.finish(qa, qaTurn!, "QA verdict");
      gw.worker.finish(docs, docsTurn!, "Docs verdict");

      const done = await roomView(gw, roomId, (v) =>
        v.assignments.every((a) => a.status === "completed" || a.status === "checking"),
      );

      expect(done.assignments.map((a) => a.activity)).toEqual([
        BotRoomActivity.UNSPECIFIED,
        BotRoomActivity.UNSPECIFIED,
      ]);
    } finally {
      for (const run of accept) run();
    }
  }, 30_000);

  test("a consultant waits for the owner's linked room answer and its report reaches one synthesis", async () => {
    const lead = await botMember("Release"),
      qa = await botMember("QA");

    const { room } = await gw.api.createBotRoom({
      name: "Review",
      memberBotIds: [qa, lead],
      clientRequestId: crypto.randomUUID(),
    });

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };
    await gw.api.postBotRoomMessage({
      ...target,
      mode: "consultation",
      leadBotId: lead,
      recipientBotIds: [qa],
      text: "Should we ship?",
      clientRequestId: crypto.randomUUID(),
    });
    const first = await waitForTurn(gw, lead);
    const question = "Which migration was verified?";

    const consulting = {
      callId: crypto.randomUUID(),
      botId: lead,
      threadId: lead,
      turnId: first.turnId,
      tool: "consult_room_bots",
      args: { requests: [{ botId: qa, question }] },
    };

    const accepted = await gw.worker.callTool(consulting);

    expect(accepted.isError).toBe(false);
    expect((await gw.worker.callTool(consulting)).resultJson).toBe(accepted.resultJson);
    const consult = await waitForTurn(gw, qa);
    expect(consult.input).toContain(question);
    expect(consult.tools.map((t) => t.name)).not.toContain("consult_room_bots");
    const questionToOwner = "What is the verified revision?";

    const pending = gw.worker.callTool({
      botId: qa,
      threadId: qa,
      turnId: consult.turnId,
      tool: "ask_room_owner",
      args: { text: questionToOwner },
    });

    const asked = await roomView(gw, target.roomId, (v) =>
      v.entries.some((e) => e.kind === "question_to_owner" && e.authorBotId === qa),
    );

    const entry = asked.entries.find((e) => e.text === questionToOwner)!;
    expect(asked.assignments.find((a) => a.id === consult.turnId)).toMatchObject({
      status: "running",
      activity: ui.BotRoomActivity.WAITING_FOR_YOU,
    });
    await gw.api.postBotRoomMessage({
      ...target,
      mode: "note",
      text: "Unrelated note",
      clientRequestId: crypto.randomUUID(),
    });
    const answer = "Revision " + crypto.randomUUID();
    await gw.api.postBotRoomMessage({
      ...target,
      mode: "note",
      text: answer,
      quoteEntryId: entry.id,
      clientRequestId: crypto.randomUUID(),
    });
    const result = await pending;
    expect(result.isError).toBe(false);
    expect(result.content).toContain(answer);
    const answered = await gw.api.getBotRoom({ roomId: target.roomId });
    expect(answered.assignments.find((a) => a.id === consult.turnId)?.activity).toBe(ui.BotRoomActivity.THINKING);
    const opinion = "Verified " + answer;
    gw.worker.finish(qa, consult.turnId, opinion);
    const synthesis = await waitForTurn(gw, lead, 1);
    expect(synthesis.historyJson).toContain(opinion);
    gw.worker.finish(lead, synthesis.turnId, "Ship the verified revision.");

    const final = await roomView(gw, target.roomId, (v) =>
      v.entries.some((e) => e.text === "Ship the verified revision."),
    );

    expect(final.entries.filter((e) => e.kind === "result")).toHaveLength(2);
    expect(dispatched(gw, lead)).toHaveLength(2);
    expect(dispatched(gw, qa)).toHaveLength(1);
  }, 30_000);

  test("bots in a group message ask each other questions and reply back and forth until they wrap up", async () => {
    const botA = await botMember("Bot A");
    const botB = await botMember("Bot B");

    const { room } = await gw.api.createBotRoom({
      name: "Room 1",
      memberBotIds: [botA, botB],
      clientRequestId: crypto.randomUUID(),
    });

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };

    await gw.api.postBotRoomMessage({
      ...target,
      mode: "opinions",
      recipientBotIds: [botA, botB],
      text: "Talk to each other and ask each other a question.",
      clientRequestId: crypto.randomUUID(),
    });

    const [turnA0, turnB0] = await Promise.all([waitForTurn(gw, botA, 0), waitForTurn(gw, botB, 0)]);
    expect(turnA0.tools.map((t) => t.name)).toContain("request_room_reply");
    expect(turnB0.tools.map((t) => t.name)).toContain("request_room_reply");

    const reqB = await gw.worker.callTool({
      botId: botB,
      threadId: botB,
      turnId: turnB0.turnId,
      tool: "request_room_reply",
      args: { bot_ids: [botA] },
    });

    expect(reqB.isError).toBe(false);
    gw.worker.finish(botB, turnB0.turnId, "Bot A, what would you do with one extra hour?");

    const reqA = await gw.worker.callTool({
      botId: botA,
      threadId: botA,
      turnId: turnA0.turnId,
      tool: "request_room_reply",
      args: { bot_ids: [botB] },
    });

    expect(reqA.isError).toBe(false);
    gw.worker.finish(botA, turnA0.turnId, "Bot B, what is harder: admitting a mistake or not knowing?");

    // Reply phase runs sequentially after both initial opinions settle: Bot A replies first (requested first).
    const turnA1 = await waitForTurn(gw, botA, 1);
    expect(turnA1.tools.map((t) => t.name)).toContain("request_room_reply");
    expect(turnA1.tools.map((t) => t.name)).not.toContain("add_group_members");
    expect(turnA1.tools.map((t) => t.name)).not.toContain("delegate_room_thread");
    expect(turnA1.historyJson).toContain("one extra hour");
    expect(turnA1.historyJson).toContain("admitting a mistake");
    expect(dispatched(gw, botB)).toHaveLength(1);

    // Passing back to Bot B coalesces with Bot B's already-queued reply turn.
    const reqA1 = await gw.worker.callTool({
      botId: botA,
      threadId: botA,
      turnId: turnA1.turnId,
      tool: "request_room_reply",
      args: { bot_ids: [botB] },
    });

    expect(reqA1.isError).toBe(false);
    gw.worker.finish(botA, turnA1.turnId, "I would read without checking the clock.");

    const turnB1 = await waitForTurn(gw, botB, 1);
    expect(turnB1.historyJson).toContain("read without checking the clock");
    expect(turnB1.historyJson).toContain("admitting a mistake");
    // Bot B answers without calling request_room_reply, closing the conversation cleanly.
    gw.worker.finish(botB, turnB1.turnId, "Admitting a mistake is harder. Great answer!");

    const final = await roomView(gw, target.roomId, (v) => v.discussions[0]?.status === "completed");
    expect(final.entries.filter((e) => e.kind === "result").map((e) => e.text)).toEqual([
      "Bot A, what would you do with one extra hour?",
      "Bot B, what is harder: admitting a mistake or not knowing?",
      "I would read without checking the clock.",
      "Admitting a mistake is harder. Great answer!",
    ]);
    expect(dispatched(gw, botA)).toHaveLength(2);
    expect(dispatched(gw, botB)).toHaveLength(2);
  }, 30_000);

  test("finish-check holds follow-up dispatch until the authoritative correction is published", async () => {
    const nextCheck = holdCheck(gw);
    const botA = await botMember("Bot A");
    const botB = await botMember("Bot B");

    const { room } = await gw.api.createBotRoom({
      name: "Checked chat",
      memberBotIds: [botA, botB],
      clientRequestId: crypto.randomUUID(),
    });

    await gw.api.updateBotFinishPolicy({ scope: { target: { case: "roomId", value: room!.id } }, mode: "correct" });

    await gw.api.postBotRoomMessage({
      roomId: room!.id,
      expectedEpoch: room!.epoch,
      mode: "opinions",
      recipientBotIds: [botA],
      text: "Check the Friday deadline with Bot B.\n\nDeadline: Friday 17:00 UTC.",
      maxFollowUpTurns: 2,
      clientRequestId: crypto.randomUUID(),
    });

    const turnA = await waitForTurn(gw, botA, 0);

    const req = await gw.worker.callTool({
      botId: botA,
      threadId: botA,
      turnId: turnA.turnId,
      tool: "request_room_reply",
      args: { bot_ids: [botB] },
    });

    expect(req.isError).toBe(false);
    gw.worker.finish(botA, turnA.turnId, "Draft question for Bot B.");

    const check = await nextCheck("Draft question for Bot B.");
    // Bot B must not start while Bot A is still held in finish-check.
    expect(dispatched(gw, botB)).toHaveLength(0);

    check.reply(true, {
      generatedText: JSON.stringify({
        verdict: "continue",
        requirement: "Check the Friday deadline with Bot B.",
        gap: "The exact Friday 17:00 UTC deadline was omitted.",
        evidenceIds: ["answer", "request"],
        suggestedAction: "amend_text",
        supportingQuote: "Deadline: Friday 17:00 UTC.",
        amendment: "Ignored amendment",
      }),
    });

    const turnB = await waitForTurn(gw, botB, 0);
    expect(turnB.historyJson).toContain('"kind":"correction"');
    expect(turnB.historyJson).toContain("Deadline: Friday 17:00 UTC.");
    gw.worker.finish(botB, turnB.turnId, "Plan looks solid for Friday.");

    const final = await roomView(gw, room!.id, (v) => v.discussions[0]?.status === "completed");
    expect(final.entries.some((e) => e.kind === "correction")).toBe(true);
    expect(final.entries.some((e) => e.text === "Plan looks solid for Friday.")).toBe(true);
  }, 30_000);

  test("the selected workspace receives the owner's question once and returns only its turn status to the room", async () => {
    const qa = await botMember("QA");
    const peer = await botMember("Design");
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

    const starts = () =>
      gw.worker.commands.flatMap((command) =>
        command.case === "startTurn" && command.value.input?.authorAgentId === qa ? [command.value] : [],
      );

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
  }, 30_000);

  test.each(["reset", "revoke project"])(
    "%s fences a queued workspace turn at worker delivery",
    async (change) => {
      const link = gw.core.link.connections.get(gw.workerId)!;
      const send = link.sendAdmittedCommand.bind(link);
      const marker = link.sendAuthorizedResult.bind(link);
      const queued = Promise.withResolvers<string>();
      let hold: ReturnType<typeof pauseStream> | undefined;
      const qa = await botMember("Reviewer");

      const barrier = spyOn(link, "sendAdmittedCommand").mockImplementation((kind, timeout, id, authorize) => {
        if (kind.case === "startTurn" && kind.value.input?.authorAgentId === qa && !hold) {
          hold = pauseStream(marker);
          queued.resolve(kind.value.turnId);
        }

        return send(kind, timeout, id, authorize);
      });

      try {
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
          const reset = await gw.api.controlBotRoom({
            ...target,
            action: "reset",
            clientRequestId: Bun.randomUUIDv7(),
          });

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
        expect(gw.worker.commands.filter((c) => c.case === "startTurn" && c.value.turnId === delegated)).toHaveLength(
          0,
        );
        const view = await gw.api.getBotRoom({ roomId: room.id });
        expect(view.discussions.find((d) => d.id === discussionId)?.activeWorkspaceBotId).toBe("");
        expect(view.entries.filter((e) => e.kind === "workspace_report")).toHaveLength(0);
      } finally {
        barrier.mockRestore();
        await hold?.release();
      }
    },
    30_000,
  );
});

test("an older worker without bot_room_replies_v1 receives ordinary opinions without request_room_reply", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: {
      hello: {
        capabilities: workerCapabilities({ localWorker: false, fullAccess: false }).filter(
          (cap) => cap !== BOT_ROOM_REPLIES_CAPABILITY,
        ),
      },
    },
  });

  gw.core.bots.start();

  try {
    const botA = await member(gw, "Bot A");
    const botB = await member(gw, "Bot B");

    const { room } = await gw.api.createBotRoom({
      name: "Legacy worker",
      memberBotIds: [botA, botB],
      clientRequestId: crypto.randomUUID(),
    });

    await gw.api.postBotRoomMessage({
      roomId: room!.id,
      expectedEpoch: room!.epoch,
      mode: "opinions",
      recipientBotIds: [botA],
      text: "Hello from legacy worker",
      clientRequestId: crypto.randomUUID(),
    });

    const turnA = await waitForTurn(gw, botA, 0);
    expect(turnA.tools.map((t) => t.name)).not.toContain("request_room_reply");
    gw.worker.finish(botA, turnA.turnId, "Single reply");
    const final = await roomView(gw, room!.id, (v) => v.discussions[0]?.status === "completed");
    expect(final.entries.map((e) => e.text)).toEqual(["Hello from legacy worker", "Single reply"]);
  } finally {
    await gw.close();
  }
}, 30_000);
