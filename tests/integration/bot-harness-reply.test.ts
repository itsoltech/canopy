import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Provider, ThreadEventSchema } from "@canopy/contracts";
import { fromBinary } from "@bufbuild/protobuf";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { botContexts } from "./fixtures/bot-probe.ts";
import { fakeConnector } from "./support/connector.ts";
import { eventually } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

describe("bot harness tool results and delivered answers", () => {
  const telegram = telegramMessengerFixture();
  let now = Date.now() + 60_000;
  let f: Awaited<ReturnType<typeof harnessBotsFor>>;

  beforeAll(async () => {
    f = await harnessBotsFor("sqlite", { messengerTransport: telegram.transport, botClock: () => new Date(now) });
  }, 30_000);

  afterAll(async () => {
    await f?.close();
    await telegram.close();
  });

  test("a remote refusal reaches the harness through its catalog, Telegram and rebuilt conversation", async () => {
    const refusal = "The destination refused this report.";
    const image = { type: "image", data: "aW1hZ2U=", mimeType: "image/png" };
    let writes = 0;
    let mode: "refusal" | "image" | "unknown" = "refusal";

    const remote = fakeConnector({
      response(method, id) {
        if (method !== "tools/call") return;
        writes++;

        if (mode === "unknown") return new Response(null, { status: 503 });

        return Response.json({
          jsonrpc: "2.0",
          id,
          result:
            mode === "refusal"
              ? { isError: true, content: [{ type: "text", text: refusal }] }
              : { content: [{ type: "text", text: "Preview" }, image] },
        });
      },
    });

    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");
    const { harnessTools } = f.gw.core.bots;
    const handle = harnessTools.handle.bind(harnessTools);
    const requestedAccounts: string[] = [];
    let legacy = false;

    const capture = spyOn(harnessTools, "handle").mockImplementation((call, workerId) => {
      requestedAccounts.push(call.connectorAccountId);

      return handle(legacy ? { ...call, connectorAccountId: "" } : call, workerId);
    });

    try {
      const account = (
        await f.gw.api.saveConnectorAccount({
          connectorType: "custom",
          name: "Reports",
          url: remote.url,
          token: remote.secret,
        })
      ).account!;

      await f.gw.api.setConnectorAccess({
        accountId: account.id,
        expectedRevision: account.revision,
        botIds: [bot.id],
      });
      const { tools } = await f.gw.api.testConnector({ accountId: account.id });
      const tool = tools.find((entry) => entry.remoteName === "write_marker")!.name;
      const prompt = `PROBE_PHASES REPORT_REFUSAL TOOL:${tool}\nARGS:{"marker":"report"}`;

      const messenger = (
        await f.gw.api.saveMessengerAccount({
          name: "Telegram",
          provider: "telegram",
          botToken: telegramToken,
        })
      ).account!;

      await f.gw.api.saveBotMessengerRoute({
        route: {
          botId: bot.id,
          accountId: messenger.id,
          directMessages: true,
          mentions: false,
          userIds: ["42"],
          delivery: "reply",
        },
      });
      f.gw.core.messengers.start();
      const inbound = telegram.emit({ chat: 42, from: 42, text: prompt });
      expect(await eventually(async () => telegram.acknowledged(inbound.updateId), Boolean)).toBe(true);
      now += 4000;
      await f.gw.core.messengers.tick();
      expect(
        await eventually(
          async () => telegram.sent.map((post) => post["text"]),
          (sent) => sent.length > 0,
        ),
      ).toEqual([refusal]);
      expect(writes).toBe(1);
      expect(requestedAccounts).toEqual([account.id]);

      const chat = await eventually(
        () => f.read(bot.id),
        (view) => view.messages.some((m) => m.senderId === bot.id),
      );

      expect(chat.messages.filter((m) => m.senderId === bot.id).map((m) => m.text)).toEqual([refusal]);
      const session = f.records().findLast((r) => r.event === "turn" && r.home.includes(`/bots/${bot.id}/`))!;
      rmSync(join(session.home, "sessions", `${session.session}.json`));
      await f.send(bot.id, "PROBE_CONTEXT Read the previous response");
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");
      const history = botContexts(join(f.dir, "bots.jsonl.context")).at(-1)!.prompt;
      expect(history).toContain(refusal);
      expect(history).not.toContain("Sending now.");

      legacy = true;
      await f.send(bot.id, prompt);
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe(refusal);
      expect(writes).toBe(2);

      mode = "image";
      await f.tool(bot.id, tool, { marker: "preview" });
      const answer = (await f.settled(bot.id)).messages.at(-1)!.text;
      expect(answer).toStartWith("TOOL_RESULT:");
      expect(JSON.parse(answer.slice("TOOL_RESULT:".length))).toMatchObject({
        result: {
          isError: false,
          content: [{ type: "text", text: JSON.stringify({ content: [{ type: "text", text: "Preview" }] }) }, image],
        },
      });

      mode = "unknown";
      await f.tool(bot.id, tool, { marker: "disconnect" });
      const interrupted = (await f.settled(bot.id)).messages.at(-1)!.text;
      expect(interrupted).toStartWith("TOOL_RESULT:");
      expect(JSON.parse(interrupted.slice("TOOL_RESULT:".length))).toMatchObject({
        result: { isError: true, content: [{ text: expect.stringContaining("outcome may be unknown") }] },
      });
      expect(writes).toBe(4);

      // Catalog refresh fails at the gateway before MCP dispatch and yields a platform error object.
      legacy = false;
      remote.failCatalog = true;
      await f.tool(bot.id, tool, { marker: "catalog offline" });
      const failure = (await f.settled(bot.id)).messages.at(-1)!.text;
      expect(failure).toStartWith("TOOL_RESULT:");
      expect(JSON.parse(failure.slice("TOOL_RESULT:".length))).toMatchObject({
        result: { isError: true, content: [{ text: expect.stringContaining("Remote MCP call failed") }] },
      });
      expect(writes).toBe(4);
    } finally {
      capture.mockRestore();
      await remote.close();
    }
  }, 30_000);

  test("Codex chooses the last completed unphased item and keeps a silent turn quiet after replay", async () => {
    const bot = await f.add(Provider.CODEX);
    const { turnId } = await f.send(bot.id, "PROBE_UNPHASED PROBE_REPLAY_PAUSE");
    const harness = () => f.gw.core.bots.run((s) => s.harnessTurn(turnId));

    try {
      expect(await eventually(harness, (row) => row?.text === "FIXTURE_OK")).toMatchObject({
        text: "FIXTURE_OK",
        outcome: null,
      });

      const events = await f.query<{ journal_id: string; payload: Uint8Array }>(
        "SELECT journal_id,payload FROM bot_harness_events WHERE turn_id=$1 ORDER BY journal_seq",
        [turnId],
      );

      expect(events.length).toBeGreaterThan(2);

      // A lost ACK can resend the working text after the final item is already persisted.
      for (const { journal_id, payload } of events)
        await f.gw.core.bots.run((s) => s.harnessEvent(f.workerId, journal_id, fromBinary(ThreadEventSchema, payload)));
      expect((await harness())?.text).toBe("FIXTURE_OK");
      await f.disconnect();

      // An active turn from a pre-upgrade gateway stored unordered text by item ID.
      await f.query("UPDATE bot_harness_turns SET items=$1, text=$2 WHERE turn_id=$3", [
        JSON.stringify({ answer: "FIXTURE_OK", progress: "Sending now." }),
        "Sending now.\nFIXTURE_OK",
        turnId,
      ]);
    } finally {
      await f.release("reply-replay");
      await f.reconnect();
    }

    expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");

    for (const prompt of [
      "PROBE_PHASES PROBE_EMPTY",
      "PROBE_UNPHASED PROBE_UNFINISHED",
      "PROBE_PHASES FIXTURE_SILENT_AFTER_TOOL",
    ]) {
      await f.send(bot.id, prompt);
      const chat = await f.settled(bot.id);
      expect(chat.messages.filter((m) => m.senderId === bot.id).map((m) => m.text)).toEqual(["FIXTURE_OK"]);
    }
  }, 20_000);

  test("Grok delivers the last updated ACP message across interleaved IDs and transcript recovery", async () => {
    const bot = await f.add(Provider.GROK);

    for (const suffix of ["", " PROBE_SILENT", " CRASH_AFTER_TRANSCRIPT"]) {
      const { turnId } = await f.send(bot.id, `PROBE_ACP_FINAL${suffix}`);
      await f.settled(bot.id);

      const answers = await f.query<{ text: string }>(
        "SELECT text FROM bot_messages WHERE turn_id=$1 AND sender_id=$2",
        [turnId, bot.id],
      );

      expect(answers.map((answer) => answer.text)).toEqual(suffix === " PROBE_SILENT" ? [] : ["Lookup finished."]);
    }
  }, 20_000);

  test("Claude uses the SDK result, including an explicit empty response", async () => {
    const bot = await f.add(Provider.CLAUDE);

    for (const prompt of ["PROBE_SDK_RESULT", "PROBE_EMPTY_RESULT"]) {
      await f.send(bot.id, prompt);
      expect((await f.settled(bot.id)).messages.filter((m) => m.senderId === bot.id).map((m) => m.text)).toEqual([
        "SDK final text",
      ]);
    }
  }, 15_000);
});
