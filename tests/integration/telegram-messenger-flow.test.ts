import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import sharp from "sharp";
import { eventually } from "./support/gateway.ts";
import { harnessBots, harnessBotsFor } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

test.skipIf(!dockerAvailable)(
  "Telegram queues alongside Canopy and delivers group replies and DMs to their original chats",
  async () => {
    const telegram = telegramMessengerFixture();
    let clockOffset = 0;

    const f = await harnessBots({
      messengerTransport: telegram.transport,
      botClock: () => new Date(Date.now() + clockOffset),
    });

    const flush = async () => {
      clockOffset += 4000;
      await f.gw.core.messengers.tick();
    };

    try {
      const bot = await f.add(Provider.CODEX);

      const account = (
        await f.gw.api.saveMessengerAccount({ name: "Fixture Telegram", provider: "telegram", botToken: telegramToken })
      ).account!;

      expect(account).toMatchObject({ provider: "telegram", externalId: "telegram:777" });

      const refused = await f.gw.api
        .saveBotMessengerRoute({
          route: {
            botId: bot.id,
            accountId: account.id,
            channelIds: ["CGENERAL"],
            userIds: ["42"],
            directMessages: false,
            mentions: true,
            observe: false,
            delivery: "reply",
            instructions: "",
          },
        })
        .then(
          () => "",
          (error: Error) => String(error),
        );

      expect(refused).toContain("Use Telegram channel IDs");

      const route = (
        await f.gw.api.saveBotMessengerRoute({
          route: {
            botId: bot.id,
            accountId: account.id,
            channelIds: ["-100200"],
            userIds: ["42"],
            directMessages: true,
            mentions: true,
            observe: false,
            delivery: "reply",
            instructions: "Answer the conversation.",
          },
        })
      ).route!;

      // Shared channel background reads Slack history, so other providers never enable it.
      expect(route.channelContext).toBe(false);

      f.gw.core.messengers.start();
      expect(
        await eventually(
          async () => (await f.gw.api.listMessengerAccounts({})).accounts.find((a) => a.id === account.id)?.status,
          (status) => status === "connected",
        ),
      ).toBe("connected");

      const ownerTurn = await f.send(bot.id, "HOLD:deploy checking the release from Canopy");
      expect(await eventually(() => f.gw.core.bots.run((s) => s.harnessTurn(ownerTurn.turnId)), Boolean)).toBeDefined();
      const mention = telegram.emit({ chat: -100200, from: 42, text: "is the deploy done?", mention: true });
      expect(await eventually(async () => telegram.acknowledged(mention.updateId), Boolean)).toBe(true);
      await flush();

      const queued = await eventually(
        () =>
          f.query<{ status: string }>("SELECT status FROM bot_turns WHERE bot_id=$1 AND conversation_id IS NOT NULL", [
            bot.id,
          ]),
        (rows) => rows.length === 1,
      );

      expect(queued).toEqual([{ status: "queued" }]);
      expect(telegram.sent).toHaveLength(0);
      await f.release("deploy");
      await eventually(
        async () => telegram.sent.length,
        (n) => n === 1,
      );

      expect(telegram.sent[0]).toMatchObject({
        chat_id: "-100200",
        reply_parameters: { message_id: mention.messageId },
      });
      expect(String(telegram.sent[0]!["text"])).toContain("FIXTURE_OK");

      const [first] = await eventually(
        () =>
          f.query<{ conversation_id: string; message_id: string }>(
            "SELECT conversation_id,message_id FROM messenger_outbound WHERE status='sent'",
          ),
        (rows) => rows.length === 1,
      );

      // A plain reply to the bot's message, without a mention, continues the same conversation.
      const followup = telegram.emit({
        chat: -100200,
        from: 42,
        text: "and staging?",
        replyTo: { id: Number(first!.message_id), from: 777 },
      });

      await eventually(async () => telegram.acknowledged(followup.updateId), Boolean);
      await flush();
      await eventually(
        async () => telegram.sent.length,
        (n) => n === 2,
      );

      expect(telegram.sent[1]).toMatchObject({ reply_parameters: { message_id: mention.messageId } });
      expect(await f.query("SELECT DISTINCT conversation_id FROM bot_turns WHERE conversation_id IS NOT NULL")).toEqual(
        [{ conversation_id: first!.conversation_id }],
      );
      expect(
        f
          .inputs()
          .at(-1)!
          .parts.map((p) => p.text ?? "")
          .join("\n"),
      ).toContain("and staging?");

      const direct = telegram.emit({ chat: 42, from: 42, text: "a private question" });
      await eventually(async () => telegram.acknowledged(direct.updateId), Boolean);
      await flush();
      await eventually(
        async () => telegram.sent.length,
        (n) => n === 3,
      );

      expect(telegram.sent[2]).toMatchObject({ chat_id: "42" });
      expect(telegram.sent[2]!["reply_parameters"]).toBeUndefined();
      expect(await f.query("SELECT direct FROM bot_channel_conversations WHERE channel_id='42'")).toEqual([
        { direct: true },
      ]);

      const outsider = telegram.emit({ chat: -100200, from: 43, text: "let me in", mention: true });
      await eventually(async () => telegram.acknowledged(outsider.updateId), Boolean);
      await flush();
      expect(await f.query("SELECT id FROM bot_channel_messages WHERE author_id='43'")).toEqual([]);

      const chat = await f.read(bot.id);
      expect(chat.messages).toContainEqual(
        expect.objectContaining({
          senderId: bot.id,
          recipientId: "channel",
          messengerLabel: expect.stringContaining("-100200"),
          text: "FIXTURE_OK",
        }),
      );
    } finally {
      await f.close();
      await telegram.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "a file sent with send_attachment leaves with the conversation reply, not the owner's chat",
  async () => {
    const telegram = telegramMessengerFixture();
    let clockOffset = 0;

    const f = await harnessBots({
      messengerTransport: telegram.transport,
      botClock: () => new Date(Date.now() + clockOffset),
    });

    const reply = async (count: number) => {
      clockOffset += 4000;
      await f.gw.core.messengers.tick();
      expect(
        await eventually(
          async () => telegram.sent.length,
          (n) => n === count,
        ),
      ).toBe(count);
    };

    try {
      const bot = await f.add(Provider.CODEX);

      const account = (
        await f.gw.api.saveMessengerAccount({ name: "Fixture Telegram", provider: "telegram", botToken: telegramToken })
      ).account!;

      await f.gw.api.saveBotMessengerRoute({
        route: {
          botId: bot.id,
          accountId: account.id,
          channelIds: ["-100200"],
          userIds: ["42"],
          mentions: true,
          delivery: "reply",
          instructions: "Prepare requested files.",
        },
      });
      f.gw.core.messengers.start();

      const request = telegram.emit({
        chat: -100200,
        from: 42,
        text: 'TOOL:write_file\nARGS:{"path":"report.txt","text":"Weekly report"}',
        mention: true,
      });

      await eventually(async () => telegram.acknowledged(request.updateId), Boolean);
      await reply(1);

      const [first] = await eventually(
        () => f.query<{ message_id: string }>("SELECT message_id FROM messenger_outbound WHERE status='sent'"),
        (rows) => rows.length === 1,
      );

      const send = telegram.emit({
        chat: -100200,
        from: 42,
        text: 'TOOL:send_attachment\nARGS:{"path":"report.txt"}',
        replyTo: { id: Number(first!.message_id), from: 777 },
      });

      await eventually(async () => telegram.acknowledged(send.updateId), Boolean);
      await reply(3);

      expect(telegram.sent.map((body) => body["method"])).toEqual(["sendMessage", "sendMessage", "sendDocument"]);
      expect(telegram.sent[2]).toMatchObject({
        chat_id: "-100200",
        file: "report.txt",
        bytes: "Weekly report".length,
        reply_parameters: { message_id: request.messageId },
      });

      // The file belongs to the external conversation; the owner's private chat gets no copy.
      const chat = await f.read(bot.id);
      expect(chat.messages.some((m) => m.attachments.length > 0)).toBe(false);
    } finally {
      await f.close();
      await telegram.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "a Telegram document reaches the bot and remains shareable in Canopy until the sender removes it",
  async () => {
    const telegram = telegramMessengerFixture();
    const content = "Fixture content read from the Telegram document";
    let clockOffset = 0;

    const f = await harnessBots({
      messengerTransport: telegram.transport,
      botClock: () => new Date(Date.now() + clockOffset),
    });

    try {
      const bot = await f.add(Provider.CODEX);

      const account = (
        await f.gw.api.saveMessengerAccount({ name: "Fixture Telegram", provider: "telegram", botToken: telegramToken })
      ).account!;

      await f.gw.api.saveBotMessengerRoute({
        route: {
          botId: bot.id,
          accountId: account.id,
          channelIds: ["-100200"],
          userIds: ["42"],
          mentions: true,
          delivery: "reply",
          instructions: "Summarize shared files.",
        },
      });
      f.gw.core.messengers.start();

      const sent = telegram.emit({
        chat: -100200,
        from: 42,
        text: "summarize this",
        mention: true,
        document: { name: "report.txt", content },
      });

      await eventually(async () => telegram.acknowledged(sent.updateId), Boolean);
      clockOffset += 4000;
      await f.gw.core.messengers.tick();
      await eventually(
        async () => telegram.sent.length,
        (n) => n === 1,
      );

      const prompt = f
        .inputs()
        .at(-1)
        ?.parts.map((part) => part.text)
        .join("\n");

      expect(prompt).toContain("summarize this");
      expect(prompt).toContain(content);
      expect(prompt).not.toContain("attachments were unavailable");

      const [file] = await f.query<{ id: string; slack_file_id: string; name: string }>(
        "SELECT id,slack_file_id,name FROM attachments WHERE bot_id=$1",
        [bot.id],
      );

      expect(file).toMatchObject({ slack_file_id: `DOC${sent.updateId}fixturefile/report.txt`, name: "report.txt" });

      const listFiles = async () => {
        const { turnId } = await f.tool(bot.id, "list_attachments");

        const rows = await eventually(
          () =>
            f.query<{ result: { id: string }[] }>(
              "SELECT result FROM bot_tool_calls WHERE turn_id=$1 AND tool->>'name'='list_attachments' AND status='completed'",
              [turnId],
            ),
          (r) => r.length > 0,
        );

        return rows[0]?.result;
      };

      expect(await listFiles()).toMatchObject([{ id: file!.id, name: "report.txt" }]);
      const edit = telegram.emit({ chat: -100200, from: 42, edit: sent.messageId, text: "Document withdrawn." });
      expect(await eventually(async () => telegram.acknowledged(edit.updateId), Boolean)).toBe(true);
      expect(await listFiles()).toEqual([]);
      const { turnId } = await f.tool(bot.id, "send_attachment", { attachment_id: file!.id });
      expect(
        await eventually(
          () =>
            f.query<{ result: object }>("SELECT result FROM bot_tool_calls WHERE turn_id=$1 AND status='completed'", [
              turnId,
            ]),
          (rows) => rows.length > 0,
        ),
      ).toMatchObject([{ result: { error: "This file is unavailable in the current conversation." } }]);
    } finally {
      await f.close();
      await telegram.close();
    }
  },
  60_000,
);

test("a bot resumes after a Telegram image while that conversation can still share it", async () => {
  const telegram = telegramMessengerFixture();
  let now = Date.now() + 60_000;
  const f = await harnessBotsFor("sqlite", { messengerTransport: telegram.transport, botClock: () => new Date(now) });

  try {
    const bot = await f.add(Provider.CODEX);

    const account = (
      await f.gw.api.saveMessengerAccount({ name: "Fixture Telegram", provider: "telegram", botToken: telegramToken })
    ).account!;

    await f.gw.api.saveBotMessengerRoute({
      route: { botId: bot.id, accountId: account.id, directMessages: true, userIds: ["42"], delivery: "reply" },
    });
    f.gw.core.messengers.start();

    const send = async (message: Omit<Parameters<typeof telegram.emit>[0], "chat" | "from">) => {
      const event = telegram.emit({ chat: 42, from: 42, ...message });
      expect(await eventually(async () => telegram.acknowledged(event.updateId), Boolean)).toBe(true);

      return event;
    };

    const sessions = () =>
      f
        .records()
        .filter((row) => row.event === "turn")
        .map((row) => row.session);

    const run = async (message: Omit<Parameters<typeof telegram.emit>[0], "chat" | "from">) => {
      const expected = sessions().length + 1;
      const event = await send(message);
      now += 4000;
      await f.gw.core.messengers.tick();
      expect(
        await eventually(
          async () => telegram.sent.length,
          (count) => count === expected,
        ),
      ).toBe(expected);

      const all = await eventually(
        async () => sessions(),
        (rows) => rows.length === expected,
      );

      expect(all).toHaveLength(expected);
      const { parts } = f.inputs().at(-1)!;
      const text = parts.find((part) => part.type === "text")?.text;
      expect(text).toContain(message.text);

      return { event, session: all.at(-1), text, imageCount: parts.filter((part) => part.type === "image").length };
    };

    const content = await sharp({ create: { width: 24, height: 16, channels: 3, background: "#4499aa" } })
      .png()
      .toBuffer();

    const document = { name: "screenshot.png", content: new Uint8Array(content) };
    const initial = await run({ text: "Here is the screenshot", document });
    expect(initial.imageCount).toBe(1);

    const [initialFile] = await f.query<{ id: string }>("SELECT id FROM attachments WHERE bot_id=$1 AND name=$2", [
      bot.id,
      document.name,
    ]);

    expect(initialFile?.id).toBeTruthy();
    expect(initial.text).toContain(initialFile!.id);

    const followup = await run({ text: "What did it show?" });
    expect(followup.session).toBe(initial.session);
    expect(followup.imageCount).toBe(0);
    expect(followup.text).not.toContain("Conversation history from Canopy");

    await send({ edit: initial.event.messageId, text: "Screenshot withdrawn" });
    const revoked = await run({ text: "Continue after removing the file" });
    expect(revoked.session).not.toBe(followup.session);
    expect(revoked.text).toContain("Conversation history from Canopy");
    expect(revoked.text).not.toContain(initialFile!.id);

    const secondImage = await run({ text: "Here is another screenshot", document });
    expect(secondImage.session).toBe(revoked.session);
    expect(secondImage.imageCount).toBe(1);
    await f.send(bot.id, "Continue in Canopy");
    const settled = await f.settled(bot.id);
    expect(settled.messages.at(-1)?.text).toBe("FIXTURE_OK");

    const all = await eventually(
      async () => sessions(),
      (rows) => rows.length === 5,
    );

    expect(all).toHaveLength(5);
    expect(all.at(-1)).not.toBe(secondImage.session);
    const ownerParts = f.inputs().at(-1)!.parts;
    expect(ownerParts.find((part) => part.type === "text")?.text).toContain("Conversation history from Canopy");
    expect(ownerParts.filter((part) => part.type === "image")).toHaveLength(0);
  } finally {
    await f.close();
    await telegram.close();
  }
}, 60_000);
