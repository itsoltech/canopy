import { expect, test } from "bun:test";
import { BOT_ROOM_REPLIES_CAPABILITY } from "@canopy/domain/release/protocol";
import { workerCapabilities } from "../../apps/worker/src/capabilities.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { dispatched, finishGateway, holdCheck, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";

test("bots in a group message ask each other questions and reply back and forth until they wrap up", async () => {
  const gw = await finishGateway();

  try {
    const botA = await member(gw, "Bot A");
    const botB = await member(gw, "Bot B");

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
  } finally {
    await gw.close();
  }
}, 30_000);

test("finish-check holds follow-up dispatch until the authoritative correction is published", async () => {
  const gw = await finishGateway();

  try {
    const nextCheck = holdCheck(gw);
    const botA = await member(gw, "Bot A");
    const botB = await member(gw, "Bot B");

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
  } finally {
    await gw.close();
  }
}, 30_000);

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
