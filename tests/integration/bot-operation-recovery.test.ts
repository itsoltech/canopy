import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fromBinary } from "@bufbuild/protobuf";
import { Provider, ThreadEventSchema } from "@canopy/contracts";
import { Schema } from "effect";
import { botContexts } from "./fixtures/bot-probe.ts";
import { fakeConnector } from "./support/connector.ts";
import { eventually } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

const mcpReply = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      result: Schema.Struct({ isError: Schema.Boolean, content: Schema.Array(Schema.Struct({ text: Schema.String })) }),
    }),
  ),
);

const operationPage = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      operations: Schema.Array(
        Schema.Struct({ operation_id: Schema.String, tool: Schema.String, outcome: Schema.String }),
      ),
    }),
  ),
);

const noticeData = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

function toolReply(text: string) {
  expect(text).toStartWith("TOOL_RESULT:");

  return mcpReply(text.slice("TOOL_RESULT:".length)).result;
}

test("a restarted bot recovers the owner's write once and refuses its receipt after revocation in a messenger", async () => {
  let now = Date.now() + 60_000;
  const telegram = telegramMessengerFixture();

  const connector = fakeConnector({
    toolResult: { structuredContent: { status: "accepted" }, content: [{ type: "text", text: "Report accepted" }] },
  });

  const f = await harnessBotsFor("sqlite", { messengerTransport: telegram.transport, botClock: () => new Date(now) });

  try {
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const memoryMarker = `private-note-${crypto.randomUUID()}`;
    await f.tool(bot.id, "memory_save", { scope: "bot", title: "Reporting", body: "Use the report queue." });
    const saved = toolReply((await f.settled(bot.id)).messages.at(-1)!.text);

    const note = Schema.decodeSync(
      Schema.fromJsonString(
        Schema.Struct({
          note_id: Schema.String,
          revision: Schema.Number,
        }),
      ),
    )(saved.content[0]!.text);

    await f.gw.api.updateMemoryNote({
      noteId: note.note_id,
      expectedRevision: note.revision,
      title: "Reporting",
      body: memoryMarker,
      pinned: true,
    });

    const account = (
      await f.gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Reports",
        url: connector.url,
        token: connector.secret,
      })
    ).account!;

    await f.gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: account.revision, botIds: [bot.id] });

    const write = (await f.gw.api.testConnector({ accountId: account.id })).tools.find(
      (t) => t.remoteName === "write_marker",
    )!;

    const messenger = (
      await f.gw.api.saveMessengerAccount({ name: "Telegram", provider: "telegram", botToken: telegramToken })
    ).account!;

    await f.gw.api.saveBotMessengerRoute({
      route: {
        botId: bot.id,
        accountId: messenger.id,
        directMessages: true,
        userIds: ["42"],
        delivery: "reply",
      },
    });
    const fileMarker = `private-file-${crypto.randomUUID()}`;

    const { attachment } = await f.gw.api.uploadAttachment({
      name: "report.txt",
      data: new TextEncoder().encode(fileMarker),
    });

    const { turnId } = await f.gw.api.sendBotMessage({
      botId: bot.id,
      clientRequestId: crypto.randomUUID(),
      text: `PROBE_CONTEXT\nTOOL:${write.name}\nARGS:{"marker":"report sent"}`,
      attachmentIds: [attachment!.id],
    });

    const first = await f.settled(bot.id);
    expect(toolReply(first.messages.at(-1)!.text).isError).toBe(false);
    const contexts = () => botContexts(join(f.dir, "bots.jsonl.context"));
    expect(contexts().at(-1)?.prompt).toContain(fileMarker);
    expect(contexts().at(-1)?.prompt).toContain(memoryMarker);
    const writes = () => connector.calls.filter((c) => c.name === "write_marker");
    expect(writes()).toHaveLength(1);

    const [operation] = await f.query<{ id: string }>(
      "SELECT id FROM bot_tool_calls WHERE turn_id=$1 AND tool->>'name'=$2",
      [turnId, write.name],
    );

    expect(operation).toBeDefined();

    const session = () =>
      f
        .records()
        .filter((r) => r.event === "turn" && r.home.includes(`/bots/${bot.id}/`))
        .at(-1)!;

    const initial = session();
    rmSync(join(initial.home, "sessions", `${initial.session}.json`));
    await f.restartWorker();
    await f.send(bot.id, "PROBE_CONTEXT What happened to my report?");
    expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");
    expect(session().session).not.toBe(initial.session);
    expect(contexts().at(-1)?.prompt).toContain(operation!.id);
    expect(contexts().at(-1)?.prompt).not.toContain(fileMarker);
    const args = { operation_id: operation!.id };
    await f.tool(bot.id, "read_bot_operation", args);
    const allowed = toolReply((await f.settled(bot.id)).messages.at(-1)!.text);

    if (allowed.isError) throw new Error(JSON.stringify(allowed.content));
    const receipts = operationPage(allowed.content[0]!.text);
    expect(receipts.operations).toEqual([{ operation_id: operation!.id, tool: write.name, outcome: "accepted" }]);
    const privateSession = session().session;

    const grant = (await f.gw.api.listConnectors({})).accounts.find((a) => a.id === account.id)!;
    await f.gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: grant.revision, botIds: [] });
    await f.restartWorker();
    f.gw.core.messengers.start();

    const inbound = telegram.emit({
      chat: 42,
      from: 42,
      text: `PROBE_CONTEXT\nTOOL:read_bot_operation\nARGS:${JSON.stringify(args)}`,
    });

    expect(await eventually(async () => telegram.acknowledged(inbound.updateId), Boolean)).toBe(true);
    now += 4000;
    await f.gw.core.messengers.tick();
    expect(
      await eventually(
        async () => telegram.sent.length,
        (n) => n === 1,
      ),
    ).toBe(1);
    // Inspect the harness input, including instructions, as well as native identity and the independent receiver.
    const external = contexts().at(-1)!;
    expect(external.names).toContain("read_bot_operation");
    expect(external.names).not.toContain(write.name);
    expect(external.prompt).not.toContain(fileMarker);
    expect(external.instructions).not.toContain(fileMarker);
    expect(external.prompt).not.toContain(memoryMarker);
    expect(external.instructions).not.toContain(memoryMarker);
    expect(session().session).not.toBe(privateSession);

    const delivered = await eventually(
      () =>
        f.query<{ text: string }>("SELECT text FROM messenger_outbound WHERE account_id=$1 AND status='sent'", [
          messenger.id,
        ]),
      (rows) => rows.length === 1,
    );

    expect(delivered).toHaveLength(1);
    const answer = delivered[0]!.text;
    expect(toolReply(answer).isError).toBe(true);
    expect(answer).toContain("This operation is unavailable");
    expect(telegram.sent[0]?.["text"]).toContain("This operation is unavailable");
    expect(telegram.sent[0]?.["text"]).not.toContain(fileMarker);

    const externalEvents = await f.query<{ payload: Uint8Array }>(
      "SELECT e.payload FROM bot_harness_events e JOIN bot_turns t ON t.id=e.turn_id WHERE t.bot_id=$1 AND t.conversation_id IS NOT NULL",
      [bot.id],
    );

    const decisions = externalEvents.flatMap(({ payload }) => {
      const { body } = fromBinary(ThreadEventSchema, payload);

      return body.case === "notice" && body.value.code === "bot_session" ? [noticeData(body.value.dataJson)] : [];
    });

    expect(decisions).toEqual([{ provider: "codex", mode: "rebuilt", reason: "operation_read" }]);
    expect(writes()).toHaveLength(1);
  } finally {
    await f.close();
    await connector.close();
    await telegram.close();
  }
}, 30_000);

test("bot resumes after a write and rebuilds when a previously supplied receipt is revoked", async () => {
  const connector = fakeConnector();
  const f = await harnessBotsFor("sqlite");

  try {
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const account = (
      await f.gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Reports",
        url: connector.url,
        token: connector.secret,
      })
    ).account!;

    await f.gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: account.revision, botIds: [bot.id] });

    const write = (await f.gw.api.testConnector({ accountId: account.id })).tools.find(
      (t) => t.remoteName === "write_marker",
    )!;

    const { turnId } = await f.tool(bot.id, write.name, { marker: "single-write" });
    expect(toolReply((await f.settled(bot.id)).messages.at(-1)!.text).isError).toBe(false);

    const [call] = await f.query<{ id: string }>(
      "SELECT id FROM bot_tool_calls WHERE turn_id=$1 AND tool->>'name'=$2",
      [turnId, write.name],
    );

    expect(call).toBeDefined();

    const latest = () =>
      f
        .records()
        .filter((r) => r.event === "turn" && r.home.includes(`/bots/${bot.id}/`))
        .at(-1)!;

    const prompt = () => botContexts(join(f.dir, "bots.jsonl.context")).at(-1)!.prompt;

    const ask = async (text: string) => {
      const turn = await f.send(bot.id, `PROBE_CONTEXT ${text}`);
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");

      return turn.turnId;
    };

    const original = latest();
    await ask("Continue after sending the report");
    expect(latest().session).toBe(original.session);
    expect(prompt()).not.toContain(call!.id);

    // Loss of the worker cache discards its used-tool list. Only the supplied receipt can
    // require another rebuild after the otherwise unused connector is removed.
    rmSync(join(original.home, "..", "session.json"));
    await ask("Recover the outcome from history");
    const rebuilt = latest();
    expect(rebuilt.session).not.toBe(original.session);
    expect(prompt()).toContain(call!.id);
    await ask("Continue with the same access");
    expect(latest().session).toBe(rebuilt.session);
    expect(prompt()).not.toContain(call!.id);

    const current = (await f.gw.api.listConnectors({})).accounts.find((a) => a.id === account.id)!;
    await f.gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: current.revision, botIds: [] });
    const revoked = await ask("Continue after access changed");
    expect(latest().session).not.toBe(rebuilt.session);
    expect(prompt()).not.toContain(call!.id);

    const events = await f.query<{ payload: Uint8Array }>("SELECT payload FROM bot_harness_events WHERE turn_id=$1", [
      revoked,
    ]);

    const notices = events.flatMap(({ payload }) => {
      const { body } = fromBinary(ThreadEventSchema, payload);

      return body.case === "notice" && body.value.code === "bot_session" ? [noticeData(body.value.dataJson)] : [];
    });

    expect(notices).toEqual([{ provider: "codex", mode: "rebuilt", reason: "operation_changed" }]);
    expect(connector.calls.filter((c) => c.name === "write_marker")).toHaveLength(1);
  } finally {
    await f.close();
    await connector.close();
  }
}, 30_000);
