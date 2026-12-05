import { expect, test } from "bun:test";
import { ItemDeltaField, ItemStatus, ui } from "@canopy/contracts";
import { toJsonString } from "@bufbuild/protobuf";
import { dispatched, finishGateway, member, roomView } from "./fixtures/bot-room-finish.ts";
import { eventually } from "./support/gateway.ts";

const { BotRoomActivity } = ui;

test("two running room assignments report separate verified stages without reply text", async () => {
  const gw = await finishGateway();
  const accept: (() => void)[] = [];
  gw.worker.handlers.set("runBotTurn", (_value, reply) => {
    accept.push(() => reply(true));
  });

  try {
    const qa = await member(gw, "QA"),
      docs = await member(gw, "Docs");

    const projectId = (await gw.api.createProject({ name: "Room activity" })).project!.id;

    const { room } = await gw.api.createBotRoom({
      projectId,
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
    expect(activity.running).toEqual({ [qaTurn!]: BotRoomActivity.READING_ROOM, [docsTurn!]: BotRoomActivity.WRITING });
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

    expect(done.assignments.map((a) => a.activity)).toEqual([BotRoomActivity.UNSPECIFIED, BotRoomActivity.UNSPECIFIED]);
  } finally {
    for (const run of accept) run();
    await gw.close();
  }
}, 30_000);
