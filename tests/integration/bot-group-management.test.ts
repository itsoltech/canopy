import { expect, test } from "bun:test";
import { ui } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { SqlClient } from "effect/sql";
import { finishGateway, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";

const uuid = () => crypto.randomUUID();

async function foreignMember(gw: ScriptedTestGateway) {
  const id = await member(gw, "Other owner's bot");
  const owner = await gw.runtime.runPromise(GatewayStore.use((s) => s.ensureUser("another@test.local", "Another")));
  await gw.runtime.runPromise(
    SqlClient.SqlClient.use((sql) => sql`UPDATE bots SET owner_user_id=${owner} WHERE id=${id}`),
  );

  return id;
}

test("a private owner turn creates one group after approval and replays its receipt", async () => {
  const gw = await finishGateway();

  try {
    const creator = await member(gw, "Coordinator");
    const reviewer = await member(gw, "Review");
    const bot = (await gw.api.getBot({ botId: creator })).bot!;
    await gw.api.updateBot({ botId: creator, configuration: { ...bot.configuration!, approvalPolicy: "safe" } });

    const settings = (await gw.api.getSettings({})).user!;
    await gw.api.updateUserSettings({ expectedVersion: settings.version, modules: { enabled: ["bots"] } });
    const privateMarker = uuid();
    const privateText = "Create a Triage group with Coordinator and Review. Private context " + privateMarker;
    const { turnId } = await gw.api.sendBotMessage({ botId: creator, clientRequestId: uuid(), text: privateText });
    const direct = await waitForTurn(gw, creator);
    expect(direct.tools.map((t) => t.name)).toContain("create_bot_group");

    const call = {
      threadId: creator,
      botId: creator,
      turnId,
      callId: uuid(),
      tool: "create_bot_group",
      args: { name: "Triage", members: [creator, reviewer] },
    };

    const pending = gw.worker.callTool(call);

    const waiting = await eventually(
      () => gw.core.bots.run((s) => s.conversation(gw.userId, creator)),
      (view) => view.approvals.some((a) => a.status === "pending"),
    );

    const approval = waiting.approvals.find((a) => a.status === "pending");
    expect(approval?.turnId).toBe(turnId);
    expect(approval?.prompt).toContain("Triage");
    expect(approval?.prompt).toContain(creator);
    expect(approval?.prompt).toContain(reviewer);
    expect((await gw.api.listBotRooms({})).rooms).toHaveLength(0);
    await gw.api.answerBotApproval({ approvalId: approval!.id, approve: true });
    const receipt = await pending;
    expect(receipt.isError ? receipt.content : "created").toBe("created");
    expect((await gw.worker.callTool(call)).resultJson).toBe(receipt.resultJson);

    const { rooms } = await gw.api.listBotRooms({});
    expect(rooms).toHaveLength(1);
    const group = rooms[0]!;
    expect(group.name).toBe("Triage");
    expect(group.members.map((m) => m.botId).sort()).toEqual([creator, reviewer].sort());
    expect(JSON.parse(receipt.resultJson)).toMatchObject({
      group_id: group.id,
      member_count: 2,
      name: "Triage",
      path: `/bots/rooms/${group.id}`,
    });
    const view = await gw.api.getBotRoom({ roomId: group.id });
    expect(view.entries.map((e) => e.text).join("\n")).not.toContain(privateMarker);
  } finally {
    await gw.close();
  }
}, 30_000);

test("group creation rejects a foreign member and checks owner permissions on a bot-to-bot request", async () => {
  const gw = await finishGateway();

  try {
    const sender = await member(gw, "Coordinator");
    const receiver = await member(gw, "Reviewer");
    const foreign = await foreignMember(gw);

    const { turnId } = await gw.api.sendBotMessage({
      botId: sender,
      clientRequestId: uuid(),
      text: "Create a group with Reviewer and the other owner's bot.",
    });

    await waitForTurn(gw, sender);
    const direct = { botId: sender, threadId: sender, turnId };

    const rejected = await gw.worker.callTool({
      ...direct,
      tool: "create_bot_group",
      args: { name: "Triage", members: [receiver, foreign] },
    });

    expect(rejected.isError).toBe(true);

    const sent = await gw.worker.callTool({
      ...direct,
      tool: "send_bot_message",
      args: { bot_id: receiver, text: "Create a group with Reviewer and Coordinator." },
    });

    expect(sent.isError ? sent.content : "accepted").toBe("accepted");
    const peer = await waitForTurn(gw, receiver);
    expect(peer.tools.map((t) => t.name)).not.toContain("create_bot_group");

    const group = {
      threadId: receiver,
      botId: receiver,
      turnId: peer.turnId,
      tool: "create_bot_group",
      args: { name: "Triage", members: [sender, receiver] },
    };

    const denied = await gw.worker.callTool(group);
    expect(denied.isError).toBe(true);
    expect((await gw.api.listBotRooms({})).rooms).toHaveLength(0);
    const bot = (await gw.api.getBot({ botId: receiver })).bot!;
    await gw.api.updateBot({
      botId: receiver,
      configuration: { ...bot.configuration!, files: true, trustedRunPermissions: true },
    });
    const allowed = await gw.worker.callTool(group);
    expect(allowed.isError ? allowed.content : JSON.parse(allowed.resultJson)).toMatchObject({
      name: "Triage",
      member_count: 2,
    });

    const file = await gw.worker.callTool({
      threadId: receiver,
      botId: receiver,
      turnId: peer.turnId,
      tool: "send_attachment",
      args: { path: "report.md" },
    });

    expect(file.content).toContain("Bot-to-bot replies support text only");

    const common = {
      threadId: receiver,
      botId: receiver,
      turnId: peer.turnId,
      tool: "list_workers",
      callId: uuid(),
      args: {},
    };

    expect((await gw.worker.callTool(common)).isError).toBe(false);

    await gw.api.updateBot({
      botId: receiver,
      configuration: { ...bot.configuration!, trustedRunPermissions: true, approvalPolicy: "safe" },
    });
    const waiting = gw.worker.callTool({ ...group, args: { ...group.args, name: "Pending group" } });

    const cards = await eventually(
      () => gw.core.bots.run((s) => s.conversation(gw.userId, receiver)),
      (view) => view.approvals.some((a) => a.status === "pending"),
    );

    const card = cards.approvals.find((a) => a.status === "pending")!;

    await gw.api.updateBot({ botId: receiver, configuration: { ...bot.configuration!, trustedRunPermissions: false } });
    const denial = await failure(gw.api.answerBotApproval({ approvalId: card.id, approve: true }));
    expect(denial).toContain("owner permissions for this run");
    await gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    expect((await waiting).isError).toBe(true);
    expect((await gw.worker.callTool(common)).isError).toBe(true);
    const revoked = await gw.worker.callTool({ ...group, args: { ...group.args, name: "Another group" } });
    expect(revoked.isError).toBe(true);
    expect((await gw.api.listBotRooms({})).rooms.map((room) => room.name)).toEqual(["Triage"]);
  } finally {
    await gw.close();
  }
}, 30_000);

test("an invitation uses only the owner's current question and starts fresh history for the new members", async () => {
  const gw = await finishGateway();

  try {
    const host = await member(gw, "Coordinator");
    const reviewer = await member(gw, "Reviewer");
    const writer = await member(gw, "Writer");
    await member(gw, "Editor");

    const { room } = await gw.api.createBotRoom({ name: "Review", memberBotIds: [host], clientRequestId: uuid() });
    const target = { roomId: room!.id, expectedEpoch: room!.epoch };
    const oldMarker = uuid();
    const previous = "Invite Editor. Confidential notes " + oldMarker;
    await gw.api.postBotRoomMessage({ ...target, mode: "note", text: previous, clientRequestId: uuid() });
    const question = `Invite Reviewer and ${writer} to the group.`;
    await gw.api.postBotRoomMessage({
      ...target,
      mode: "opinions",
      recipientBotIds: [host],
      text: question,
      clientRequestId: uuid(),
    });

    const assignment = await waitForTurn(gw, host);
    expect(assignment.historyJson).toContain(previous);
    expect(assignment.tools.map((t) => t.name)).toContain("add_group_members");
    expect(assignment.tools.map((t) => t.name)).not.toContain("list_bots");

    const call = {
      turnId: assignment.turnId,
      botId: host,
      threadId: host,
      tool: "add_group_members",
      callId: uuid(),
      args: { members: ["Reviewer", writer] },
    };

    const denied = await gw.worker.callTool({ ...call, callId: uuid(), args: { members: ["Reviewer", "Editor"] } });
    expect(denied.isError).toBe(true);

    const before = await gw.api.getBotRoom({ roomId: target.roomId });
    expect(before.room?.epoch).toBe(target.expectedEpoch);
    expect(before.room?.members.map((m) => m.botId)).toEqual([host]);
    const receipt = await gw.worker.callTool(call);
    expect(receipt.isError ? receipt.content : "invited").toBe("invited");
    expect(JSON.parse(receipt.resultJson)).toEqual({ group_id: target.roomId, member_count: 3, added_count: 2 });
    expect((await gw.worker.callTool(call)).resultJson).toBe(receipt.resultJson);
    const changed = await gw.worker.callTool({ ...call, args: { members: [writer] } });
    expect(changed.isError).toBe(true);
    const stale = await gw.worker.callTool({ ...call, callId: uuid() });
    expect(stale.isError).toBe(true);

    const after = await gw.api.getBotRoom({ roomId: target.roomId });
    const epoch = target.expectedEpoch + 1;
    expect(after.room?.epoch).toBe(epoch);
    expect(after.room?.members.map((m) => m.botId).sort()).toEqual([host, reviewer, writer].sort());
    expect(after.entries.some((e) => e.text === previous && e.epoch === target.expectedEpoch)).toBe(true);
    const published = after.entries.filter((e) => e.epoch === epoch);
    expect(published).toHaveLength(1);
    const confirmation = published[0]!;
    expect(confirmation).toMatchObject({ kind: "membership_change", authorBotId: host });
    expect(confirmation.text).toContain("Reviewer");
    expect(confirmation.text).toContain("Writer");

    await gw.api.postBotRoomMessage({
      roomId: target.roomId,
      expectedEpoch: epoch,
      mode: "opinions",
      recipientBotIds: [reviewer],
      text: "Welcome. What do you see?",
      clientRequestId: uuid(),
    });
    const fresh = await waitForTurn(gw, reviewer);

    const page = await gw.worker.callTool({
      botId: reviewer,
      threadId: reviewer,
      turnId: fresh.turnId,
      tool: "read_room_history",
      args: {},
    });

    expect(page.isError).toBe(false);

    for (const history of [fresh.historyJson, page.resultJson]) {
      expect(history).toContain(confirmation.id);
      expect(history).not.toContain(oldMarker);
      expect(history).not.toContain(question);
    }
  } finally {
    await gw.close();
  }
}, 30_000);

test("a partial invitation and a passing mention both require a linked owner answer", async () => {
  const gw = await finishGateway();

  try {
    const host = await member(gw, "Coordinator");
    const reviewer = await member(gw, "Reviewer");
    await member(gw, "Writer");
    const foreign = await foreignMember(gw);
    const { room } = await gw.api.createBotRoom({ name: "Review", memberBotIds: [host], clientRequestId: uuid() });
    const target = { roomId: room!.id, expectedEpoch: room!.epoch };

    const requests = [
      { text: "Invite Reviewer and Writer to the group.", members: ["Reviewer", "Reviewer"], answer: "no" },
      { text: `What do Reviewer and ${foreign} think?`, members: ["Reviewer"], answer: "tak" },
    ];

    for (const [index, { text, members, answer }] of requests.entries()) {
      const posted = await gw.api.postBotRoomMessage({
        ...target,
        mode: "opinions",
        recipientBotIds: [host],
        text,
        clientRequestId: uuid(),
      });

      const discussion = posted.entries.at(-1)!.discussionId;
      const assignment = await waitForTurn(gw, host, index);
      const call = { botId: host, threadId: host, turnId: assignment.turnId, tool: "add_group_members" };

      if (answer === "tak") {
        const denied = await gw.worker.callTool({ ...call, args: { members: ["Reviewer", foreign] } });
        expect(denied.isError).toBe(true);
      }

      const pending = gw.worker.callTool({ ...call, args: { members } });

      const asked = await roomView(gw, target.roomId, (v) =>
        v.entries.some((e) => e.discussionId === discussion && e.kind === "question_to_owner"),
      );

      expect(asked.assignments.find((a) => a.id === assignment.turnId)?.activity).toBe(
        ui.BotRoomActivity.WAITING_FOR_YOU,
      );
      expect(asked.room?.epoch).toBe(target.expectedEpoch);
      expect(asked.room?.members.map((m) => m.botId)).toEqual([host]);
      const confirmation = asked.entries.find((e) => e.discussionId === discussion && e.kind === "question_to_owner")!;
      expect(confirmation.text).toContain("Reviewer");

      if (answer === "no") {
        await gw.api.postBotRoomMessage({ ...target, mode: "note", text: "yes", clientRequestId: uuid() });
      }

      await gw.api.postBotRoomMessage({
        ...target,
        mode: "note",
        text: answer,
        quoteEntryId: confirmation.id,
        clientRequestId: uuid(),
      });
      const result = await pending;
      const after = await gw.api.getBotRoom({ roomId: target.roomId });

      if (answer === "no") {
        expect(result.isError).toBe(true);
        expect(after.room?.epoch).toBe(target.expectedEpoch);
        expect(after.room?.members.map((m) => m.botId)).toEqual([host]);
        gw.worker.finish(host, assignment.turnId, "No invitation sent.");
        await roomView(gw, target.roomId, (v) =>
          v.entries.some((e) => e.discussionId === discussion && e.text === "No invitation sent."),
        );
      } else {
        expect(result.isError ? result.content : "invited").toBe("invited");
        expect(after.room?.epoch).toBe(target.expectedEpoch + 1);
        expect(after.room?.members.map((m) => m.botId).sort()).toEqual([host, reviewer].sort());
      }
    }
  } finally {
    await gw.close();
  }
}, 30_000);
