import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Provider, type RunBotTurn } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import { SqlClient } from "effect/sql";
import { finishGateway, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";
import { pauseStream } from "./fixtures/paused-worker-stream.ts";
import { fakeConnector } from "./support/connector.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";

async function rejected(request: Promise<unknown>, message: string) {
  const error = await request.then(
    () => undefined,
    (err) => ConnectError.from(err),
  );

  expect(error?.code).toBe(Code.InvalidArgument);
  expect(error?.rawMessage).toContain(message);
}

async function finishDirectTurn(gw: ScriptedTestGateway, bot: string, turn: string, text: string) {
  gw.worker.finish(bot, turn, text);

  const state = await eventually(
    () => gw.core.bots.run((store) => store.conversation(gw.userId, bot)),
    (view) => !view.working && view.messages.some((m) => m.text === text),
  );

  expect(state.working).toBe(false);
  expect(state.messages.some((m) => m.text === text)).toBe(true);
}

const uuid = () => crypto.randomUUID();
const schedule = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ schedule_id: Schema.String })));

const filePage = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ text: Schema.String, next_offset: Schema.NullOr(Schema.Number) })),
);

const read = (gw: ScriptedTestGateway, turn: RunBotTurn, materialId: string, offset?: number) =>
  gw.worker.callTool({
    threadId: turn.botId,
    botId: turn.botId,
    turnId: turn.turnId,
    tool: "read_room_material",
    args: offset === undefined ? { material_id: materialId } : { material_id: materialId, offset },
  });

describe("bot room materials and access fencing", () => {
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

  test("only owner-published file pages reach room work and a queued page is fenced when the grant is revoked", async () => {
    const link = gw.core.link.connections.get(gw.workerId)!;
    const send = link.sendAuthorizedResult.bind(link);
    let hold: ReturnType<typeof pauseStream> | undefined;
    const result = spyOn(link, "sendAuthorizedResult");

    try {
      const reader = await botMember("Reader", true);
      const peer = await botMember("Peer");

      const { room } = await gw.api.createBotRoom({
        name: "Review",
        memberBotIds: [reader, peer],
        clientRequestId: uuid(),
      });

      const target = { roomId: room!.id, expectedEpoch: room!.epoch };
      const body = "a".repeat(24 * 1024 - 1) + "📎" + uuid();

      const attachmentId = (await gw.api.uploadAttachment({ name: "report.txt", data: new TextEncoder().encode(body) }))
        .attachment!.id;

      const selection = { attachmentId };
      const preview = () => gw.api.previewBotRoomMaterial({ ...target, selection });
      // A non-addressed member is still a recipient of any resulting report.
      await rejected(preview(), "unavailable");
      const { bot } = await gw.api.getBot({ botId: peer });
      await gw.api.updateBot({
        botId: peer,
        configuration: { ...bot!.configuration!, files: true },
        projectScope: { allProjects: false, projectIds: [] },
      });
      const file = await preview();

      const stale = {
        ...target,
        mode: "opinions",
        recipientBotIds: [reader],
        text: "Read report.",
        clientRequestId: uuid(),
      };

      await rejected(
        gw.api.postBotRoomMessage({ ...stale, materials: [{ ...selection, sourceRevision: "stale" }] }),
        "Preview",
      );

      const view = await gw.api.postBotRoomMessage({
        ...stale,
        materials: [{ ...selection, sourceRevision: file.sourceRevision }],
      });

      const material = view.entries.find((e) => e.text === stale.text)!.materials[0]!;
      const turn = await waitForTurn(gw, reader);
      expect(turn.historyJson).toContain(material.id);
      expect(turn.historyJson).not.toContain(attachmentId);
      expect((await read(gw, turn, attachmentId)).isError).toBe(true);
      const first = await read(gw, turn, material.id);
      expect(first.isError).toBe(false);
      const firstPage = filePage(first.resultJson);
      expect(firstPage.next_offset).toBe(24 * 1024 - 1);
      const tail = await read(gw, turn, material.id, firstPage.next_offset!);
      expect(firstPage.text + filePage(tail.resultJson).text).toBe(body);

      hold = pauseStream(send);
      await hold.started;
      const previous = result.mock.calls.length;
      const pending = read(gw, turn, material.id, firstPage.next_offset!);
      expect(await eventually(async () => result.mock.calls.length > previous, Boolean)).toBe(true);
      await gw.api.controlBotRoom({
        ...target,
        action: "revoke_material",
        materialId: material.id,
        clientRequestId: uuid(),
      });
      await hold.release();
      const denied = await pending;
      expect(denied.isError).toBe(true);
      expect(denied.resultJson + denied.content).not.toContain("📎");
      gw.worker.finish(reader, turn.turnId, "Derived report: " + body.slice(-36));

      const after = await roomView(gw, target.roomId, (v) =>
        v.assignments.some((a) => a.id === turn.turnId && ["cancelled", "failed"].includes(a.status)),
      );

      expect(after.entries.some((e) => e.text.includes(body.slice(-36)))).toBe(false);
      const listed = await gw.api.listBotRooms({});
      expect(listed.rooms.find((r) => r.id === target.roomId)?.lastMessage?.text).toBe(stale.text);
      expect(
        after.entries.find((e) => e.id === view.entries.find((e) => e.text === stale.text)!.id)!.materials[0]!.revoked,
      ).toBe(true);
    } finally {
      result.mockRestore();
      await hold?.release();
    }
  }, 30_000);

  test("room receipt projects only selected fields and a later source revision fences both reread and report", async () => {
    const origin = await botMember("Scheduler");
    const reader = await botMember("Reviewer");

    const { room } = await gw.api.createBotRoom({
      name: "Review",
      memberBotIds: [origin, reader],
      clientRequestId: uuid(),
    });

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };
    const privateText = "Private reminder " + uuid();
    await gw.api.sendBotMessage({ botId: origin, text: privateText, clientRequestId: uuid() });
    const direct = await waitForTurn(gw, origin);
    const run_at = new Date(Date.now() + 3600_000).toISOString();

    const receipt = await gw.worker.callTool({
      threadId: origin,
      botId: origin,
      turnId: direct.turnId,
      tool: "schedule_wakeup",
      args: { run_at, prompt: privateText },
    });

    expect(receipt.isError).toBe(false);
    const operationId = schedule(receipt.resultJson).schedule_id;
    await finishDirectTurn(gw, origin, direct.turnId, "Reminder created.");
    const selection = { operationId, fields: ["outcome", "cancelled"] };
    await rejected(
      gw.api.previewBotRoomMaterial({ ...target, selection: { operationId, fields: ["arguments"] } }),
      "unavailable",
    );
    const preview = await gw.api.previewBotRoomMaterial({ ...target, selection });
    const expected = { cancelled: false, outcome: "performed" };
    expect(JSON.parse(preview.previewJson)).toEqual(expected);

    const posted = await gw.api.postBotRoomMessage({
      ...target,
      clientRequestId: uuid(),
      text: "Check the reminder.",
      mode: "opinions",
      recipientBotIds: [reader],
      materials: [{ ...selection, sourceRevision: preview.sourceRevision }],
    });

    const material = posted.entries.find((e) => e.text === "Check the reminder.")!.materials[0]!;
    const reloaded = await gw.api.getBotRoom({ roomId: target.roomId });
    expect(reloaded.entries.flatMap((e) => e.materials).find((m) => m.id === material.id)?.previewJson).toBe(
      preview.previewJson,
    );
    const turn = await waitForTurn(gw, reader);
    expect(turn.historyJson).not.toContain(privateText);
    expect((await read(gw, turn, operationId)).isError).toBe(true);
    const answer = await read(gw, turn, material.id);
    expect(answer.isError).toBe(false);
    expect(JSON.parse(answer.resultJson)).toEqual({
      kind: "operation",
      material_id: material.id,
      source_revision: preview.sourceRevision,
      fields: expected,
    });
    await gw.api.cancelBotReminder({ botId: origin, reminderId: operationId });
    expect((await read(gw, turn, material.id)).isError).toBe(true);
    gw.worker.finish(reader, turn.turnId, "The reminder is still active.");

    const end = await roomView(gw, target.roomId, (v) =>
      v.assignments.some((a) => a.id === turn.turnId && ["cancelled", "failed"].includes(a.status)),
    );

    const unavailable = end.entries.flatMap((e) => e.materials).find((m) => m.id === material.id);
    expect(unavailable?.revoked).toBe(true);
    expect(unavailable?.previewJson).toBeUndefined();
    expect(end.entries.some((e) => e.text === "The reminder is still active.")).toBe(false);
  }, 30_000);

  test("publishing a connector receipt requires a current grant for every room member", async () => {
    const remote = fakeConnector({
      toolResult: { structuredContent: { status: "accepted" }, content: [{ type: "text", text: "Accepted" }] },
    });

    try {
      const source = await botMember("Writer");
      const peer = await botMember("Peer");

      const { room } = await gw.api.createBotRoom({
        name: "Review",
        memberBotIds: [source, peer],
        clientRequestId: uuid(),
      });

      const target = { roomId: room!.id, expectedEpoch: room!.epoch };

      const account = (
        await gw.api.saveConnectorAccount({
          connectorType: "custom",
          name: "Reports",
          url: remote.url,
          token: remote.secret,
        })
      ).account!;

      const grant = async (botIds: string[]) => {
        const current = (await gw.api.listConnectors({})).accounts.find((a) => a.id === account.id)!;
        await gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: current.revision, botIds });
      };

      await grant([source]);

      const tool = (await gw.api.testConnector({ accountId: account.id })).tools.find(
        (t) => t.remoteName === "write_marker",
      )!.name;

      const write = async (index: number) => {
        await gw.api.sendBotMessage({ botId: source, text: "Record the marker.", clientRequestId: uuid() });
        const { turnId } = await waitForTurn(gw, source, index);
        const callId = uuid();

        const response = await gw.worker.callTool({
          callId,
          botId: source,
          threadId: source,
          turnId,
          tool,
          connectorAccountId: account.id,
          args: { marker: "Private write " + uuid() },
        });

        expect(response.isError).toBe(false);

        const [saved] = await gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) => sql<{ id: string }>`SELECT id FROM bot_tool_calls WHERE turn_id=${turnId} AND call_key=${callId}`,
          ),
        );

        await finishDirectTurn(gw, source, turnId, "Recorded " + index);

        return { operationId: saved!.id, fields: ["outcome"] };
      };

      const first = await write(0);
      await rejected(gw.api.previewBotRoomMaterial({ ...target, selection: first }), "unavailable");
      await grant([source, peer]);
      const selection = await write(1);
      const preview = await gw.api.previewBotRoomMaterial({ ...target, selection });
      expect(JSON.parse(preview.previewJson)).toEqual({ outcome: "accepted" });

      const posted = await gw.api.postBotRoomMessage({
        ...target,
        mode: "opinions",
        recipientBotIds: [peer],
        text: "Confirm the new write.",
        clientRequestId: uuid(),
        materials: [{ ...selection, sourceRevision: preview.sourceRevision }],
      });

      const material = posted.entries.find((e) => e.text === "Confirm the new write.")!.materials[0]!;
      const turn = await waitForTurn(gw, peer);
      expect((await read(gw, turn, material.id)).isError).toBe(false);
      await grant([source]);
      expect((await read(gw, turn, material.id)).isError).toBe(true);
      gw.worker.finish(peer, turn.turnId, "The write was accepted.");

      const end = await roomView(gw, target.roomId, (v) =>
        v.assignments.some((a) => a.id === turn.turnId && a.status === "failed"),
      );

      expect(end.entries.some((e) => e.text === "The write was accepted.")).toBe(false);
      expect(remote.calls.filter((c) => c.name === "write_marker")).toHaveLength(2);
    } finally {
      await remote.close();
    }
  }, 30_000);

  test("losing a member’s source project grant fences inherited file reports throughout the room", async () => {
    const writer = await botMember("Writer", true);
    const reviewer = await botMember("Reviewer", true);

    const { room } = await gw.api.createBotRoom({
      name: "Review",
      memberBotIds: [writer, reviewer],
      clientRequestId: uuid(),
    });

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };
    const marker = uuid();

    const file = (await gw.api.uploadAttachment({ name: "report.txt", data: new TextEncoder().encode(marker) }))
      .attachment!;

    const projectId = (await gw.api.createProject({ name: "Handover" })).project!.id;

    const workspace = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" }))
      .workspace!;

    await gw.api.createThread({
      projectId,
      workspaceId: workspace.id,
      title: "Handover file",
      provider: Provider.CODEX,
      initialMessage: "Review this handover.",
      initialAttachmentIds: [file.id],
      clientRequestId: uuid(),
    });
    const bot = (await gw.api.getBot({ botId: reviewer })).bot!;

    const grant = (projectIds: string[]) =>
      gw.api.updateBot({
        botId: reviewer,
        configuration: bot.configuration,
        projectScope: { allProjects: false, projectIds },
      });

    const selection = { attachmentId: file.id };
    await grant([]);
    await rejected(gw.api.previewBotRoomMaterial({ ...target, selection }), "unavailable");
    await grant([projectId]);
    const { sourceRevision } = await gw.api.previewBotRoomMaterial({ ...target, selection });

    const posted = await gw.api.postBotRoomMessage({
      ...target,
      clientRequestId: uuid(),
      mode: "opinions",
      recipientBotIds: [writer],
      text: "Read the file.",
      materials: [{ ...selection, sourceRevision }],
    });

    const material = posted.entries.find((e) => e.text === "Read the file.")!.materials[0]!;
    const first = await waitForTurn(gw, writer);
    expect(filePage((await read(gw, first, material.id)).resultJson).text).toBe(marker);
    const report = "The file contains " + marker;
    gw.worker.finish(writer, first.turnId, report);
    await roomView(gw, target.roomId, (v) => v.entries.some((e) => e.text === report));

    const ask = (text: string) =>
      gw.api.postBotRoomMessage({
        ...target,
        clientRequestId: uuid(),
        mode: "opinions",
        recipientBotIds: [reviewer],
        text,
      });

    await ask("Summarize the report.");
    const pending = await waitForTurn(gw, reviewer);
    expect(pending.historyJson).toContain(marker);
    await grant([]);
    gw.worker.finish(reviewer, pending.turnId, "Another copy " + marker);

    const stopped = await roomView(gw, target.roomId, (v) =>
      v.assignments.some((a) => a.id === pending.turnId && a.status === "failed"),
    );

    expect(stopped.entries.some((e) => e.text === "Another copy " + marker)).toBe(false);
    await ask("What is still available?");
    const after = await waitForTurn(gw, reviewer, 1);
    expect(after.historyJson).not.toContain(marker);

    const history = await gw.worker.callTool({
      botId: reviewer,
      threadId: reviewer,
      turnId: after.turnId,
      tool: "read_room_history",
      args: {},
    });

    expect(history.isError).toBe(false);
    expect(history.resultJson).toContain("What is still available?");
    expect(history.resultJson).not.toContain(marker);
    gw.worker.finish(reviewer, after.turnId, "The source has been withdrawn.");
    await roomView(gw, target.roomId, (v) => v.entries.some((e) => e.text === "The source has been withdrawn."));
  }, 30_000);
});
