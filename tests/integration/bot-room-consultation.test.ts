import { expect, test } from "bun:test";
import { ui } from "@canopy/contracts";
import { finishGateway, member, waitForTurn, roomView, dispatched } from "./fixtures/bot-room-finish.ts";

test("a consultant waits for the owner's linked room answer and its report reaches one synthesis", async () => {
  const gw = await finishGateway();

  try {
    const lead = await member(gw, "Release"),
      qa = await member(gw, "QA");

    const projectId = (await gw.api.createProject({ name: "Release room" })).project!.id;

    const { room } = await gw.api.createBotRoom({
      projectId,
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
  } finally {
    await gw.close();
  }
}, 30_000);
