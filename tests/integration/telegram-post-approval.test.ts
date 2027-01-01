import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create, fromBinary } from "@bufbuild/protobuf";
import { AgentToolCallSchema, type AgentToolResult, CommandSchema, Provider } from "@canopy/contracts";
import { Schema } from "effect";
import type { JsonObject } from "@canopy/domain";
import { discordChannel, discordMessengerFixture, discordToken } from "./support/discord-messenger.ts";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases, harnessBotsFor } from "./support/harness-bots.ts";
import { slackMessengerFixture } from "./support/slack-messenger.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

describe.each(botTestDatabases)("posts to subscribed messengers on %s", (database) => {
  const toolName = "post_telegram_message";
  const channel = "-100200";
  const otherChannel = "-100201";
  let telegram: ReturnType<typeof telegramMessengerFixture>;
  let discord: ReturnType<typeof discordMessengerFixture>;
  let slack: ReturnType<typeof slackMessengerFixture>;
  let afterUpload: (() => Promise<void>) | undefined;
  let f: Awaited<ReturnType<typeof harnessBotsFor>>;
  let accountId: string;

  beforeAll(async () => {
    telegram = telegramMessengerFixture();
    discord = discordMessengerFixture();
    slack = slackMessengerFixture();
    f = await harnessBotsFor(database, {
      messengerTransport: {
        ...telegram.transport,
        ...slack.transport,
        ...discord.transport,
        fetch: async (input, init) => {
          const request = new Request(input, init);
          const response = await fetch(request);

          if (new URL(request.url).pathname.startsWith("/upload/")) await afterUpload?.();

          return response;
        },
        connect: (url) =>
          new URL(url).hostname.endsWith(".slack.com")
            ? slack.transport.connect!(url)
            : discord.transport.connect!(url),
      },
    });

    const { account } = await f.gw.api.saveMessengerAccount({
      name: "Team Telegram",
      provider: "telegram",
      botToken: telegramToken,
    });

    accountId = account!.id;
  }, 60_000);

  afterAll(async () => {
    await f?.close();
    await telegram?.close();
    await discord?.close();
    await slack?.close();
  });

  async function toolResults(turnId: string) {
    const rows = await f.query<{ result: string }>(
      "SELECT CAST(result AS TEXT) AS result FROM bot_tool_calls WHERE turn_id=$1",
      [turnId],
    );

    const decode = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

    return rows.map(({ result }) => ({ result: decode(result) }));
  }

  async function subscribe() {
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const { route } = await f.gw.api.saveBotMessengerRoute({
      route: { botId: bot.id, accountId, channelIds: [channel, otherChannel], userIds: ["42"], delivery: "notify" },
    });

    return route!;
  }

  async function pending(botId: string) {
    const card = await eventually(
      async () => (await f.read(botId)).approvals.find((a) => a.status === "pending"),
      Boolean,
    );

    if (!card) throw new Error("Expected a pending messenger approval");

    return card;
  }

  async function approvePending(botId: string) {
    const card = await pending(botId);
    await f.gw.api.answerBotApproval({ approvalId: card.id, approve: true });
  }

  function receipt(reply: AgentToolResult) {
    expect(reply.isError).toBe(false);

    return Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject))(reply.content);
  }

  function toolInvoker(botId: string, turnId: string) {
    return (toolName: string, args: JsonObject, callId: string = crypto.randomUUID()) => {
      const argumentsJson = JSON.stringify(args);
      const call = create(AgentToolCallSchema, { callId, botId, threadId: botId, turnId, toolName, argumentsJson });

      return f.gw.core.bots.harnessTools.handle(call, f.workerId);
    };
  }

  async function page(botId: string, cursor = "", beforeSeq = 0n) {
    const abort = new AbortController();

    try {
      for await (const chat of f.gw.api.watchBotConversation(
        { botId, incremental: true, cursor, beforeSeq, pageSize: 5 },
        { signal: abort.signal, timeoutMs: 5000 },
      ))
        return chat;
      throw new Error("Missing bot conversation");
    } finally {
      abort.abort();
    }
  }

  test("a Canopy file becomes a standalone Telegram document and stays available on the following turn", async () => {
    const { api } = f.gw;
    const { botId } = await subscribe();
    const data = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0xff, 13, 10]);
    const { attachment } = await api.uploadAttachment({ botId, name: "export.zip", data });
    const file = attachment!;
    const args = { account_id: accountId, channel, attachment_ids: [file.id] };
    const before = telegram.sent.length;
    const uploadsBefore = telegram.uploaded.length;

    const { turnId } = await api.sendBotMessage({
      botId,
      attachmentIds: [file.id],
      text: `TOOL:${toolName}\nARGS:${JSON.stringify(args)}`,
      clientRequestId: crypto.randomUUID(),
    });

    const card = await pending(botId);
    expect(card.fields.find((f) => f.label === "Files")?.value).toContain(file.name);
    expect(telegram.sent).toHaveLength(before);
    await api.answerBotApproval({ approvalId: card.id, approve: true });
    const published = (await f.settled(botId)).messages.filter((m) => m.recipientId === "channel");
    expect(published).toMatchObject([{ senderId: botId, text: "", attachments: [{ id: file.id, name: file.name }] }]);
    expect(telegram.sent.slice(before)).toEqual([
      { method: "sendDocument", chat_id: channel, file: file.name, bytes: data.byteLength },
    ]);
    expect(telegram.uploaded.slice(uploadsBefore)).toEqual([data]);
    expect(await toolResults(turnId)).toMatchObject([
      { result: { channel_id: channel, message_id: String(telegram.receipts.at(-1)!.message_id) } },
    ]);
    expect((await api.getAttachment({ attachmentId: published[0]!.attachments[0]!.id })).data).toEqual(data);

    const next = await f.tool(botId, "list_attachments");
    await f.settled(botId);
    expect(await toolResults(next.turnId)).toMatchObject([
      { result: [{ id: file.id, name: file.name, size_bytes: data.byteLength }] },
    ]);

    const [row] = await f.query<{ payload: Uint8Array }>(
      "SELECT c.payload FROM worker_commands c JOIN bot_harness_turns h ON c.id=h.command_id WHERE h.turn_id=$1",
      [next.turnId],
    );

    const command = fromBinary(CommandSchema, row!.payload).kind;

    if (command.case !== "runBotTurn") throw new Error("Missing file lookup turn");

    const history = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.JsonObject)))(
      command.value.historyJson,
    );

    expect(history).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        source: expect.objectContaining({ destination: expect.stringContaining(channel) }),
        text: expect.stringContaining(`[${file.id}] "export.zip"`),
      }),
    );

    const other = await f.add(Provider.CODEX);
    const foreign = (await api.uploadAttachment({ botId: other.id, name: "private.bin", data })).attachment!;
    await api.sendBotMessage({ botId: other.id, attachmentIds: [foreign.id], clientRequestId: crypto.randomUUID() });
    await f.settled(other.id);
    await f.tool(botId, toolName, { ...args, attachment_ids: [file.id, foreign.id] });
    const refused = await f.settled(botId);
    expect(refused.messages.at(-1)?.text).toMatch(/unavailable in the current conversation/i);
    expect(refused.approvals).toHaveLength(1);
    expect(telegram.uploaded).toHaveLength(uploadsBefore + 1);

    await f.tool(botId, toolName, args);
    const waiting = await pending(botId);
    const config = (await api.getBot({ botId })).bot!.configuration!;
    await api.updateBot({ botId, configuration: { ...config, files: false } });
    await api.answerBotApproval({ approvalId: waiting.id, approve: true });
    expect((await f.settled(botId)).messages.at(-1)?.text).toMatch(/files.*disabled|enable.*files/i);
    expect(telegram.uploaded).toHaveLength(uploadsBefore + 1);
  }, 30_000);

  test("a reply needs approval for its destination, and removing the subscription fences a pending post", async () => {
    const { api } = f.gw;
    const route = await subscribe();
    const { botId } = route;

    const post = (message: string, dest = channel, replyTo?: string) =>
      f.tool(botId, toolName, { account_id: accountId, channel: dest, message, ...(replyTo && { reply_to: replyTo }) });

    const message = "Alfredo, the `<export>` error is fixed.";
    const before = telegram.sent.length;

    await post(message, channel, "9007199254740993");
    const invalid = await f.settled(botId);
    expect(invalid.messages.at(-1)?.text).toMatch(/message[_ ]id/i);
    expect(invalid.approvals).toHaveLength(0);

    const { turnId } = await post(message, channel, "41");
    const card = await pending(botId);
    expect(Object.fromEntries(card.fields.map(({ label, value }) => [label, value]))).toMatchObject({
      Channel: channel,
      "Reply to": "41",
      Message: message,
    });
    expect(card.ruleOptions).toEqual([
      expect.objectContaining({ kind: "telegram_post", targetId: accountId, toolName: channel }),
    ]);
    expect(telegram.sent).toHaveLength(before);
    const rule = card.ruleOptions[0]!;
    await api.answerBotApproval({ approvalId: card.id, approve: true, ruleOptionId: rule.id });
    await f.settled(botId);
    const initial = await page(botId);
    const replies = initial.messages.filter((m) => m.recipientId === "channel");
    expect(replies).toMatchObject([
      {
        senderId: botId,
        text: message,
        messengerLabel: "Telegram · Team Telegram · channel -100200 · thread 41",
        messengerPost: { accountName: "Team Telegram", approvalId: "" },
      },
    ]);
    const thread = replies[0]!.messengerPost!.destinationKey;
    expect(thread).toMatch(/^[a-f0-9]{64}$/);
    expect(telegram.sent).toHaveLength(before + 1);
    const sent = telegram.sent[before]!;
    expect(sent).toMatchObject({ method: "sendMessage", chat_id: channel, text: message });
    expect(sent).not.toHaveProperty("parse_mode");
    expect(sent["reply_parameters"]).toEqual({ message_id: 41 });
    expect(await toolResults(turnId)).toEqual([
      {
        result: expect.objectContaining({
          channel_id: channel,
          message_id: String(telegram.receipts.at(-1)!.message_id),
          confirmation: expect.stringContaining("Telegram"),
        }),
      },
    ]);

    const fullMessage = "x".repeat(4096);
    const top = await post(fullMessage);
    await f.settled(botId);
    const delta = await page(botId, initial.cursor);
    expect(delta.delta).toBe(true);
    const automatic = delta.approvals.find((a) => a.turnId === top.turnId)!;
    expect(automatic.allowedByRule?.id).toBe(rule.id);
    const published = delta.messages.find((m) => m.recipientId === "channel")!.messengerPost!;
    expect(published.approvalId).toBe(automatic.id);
    expect(published.destinationKey).not.toBe(thread);
    expect(telegram.sent).toHaveLength(before + 2);
    expect(telegram.sent.at(-1)).toMatchObject({ chat_id: channel, text: fullMessage });
    expect(telegram.sent.at(-1)).not.toHaveProperty("reply_parameters");

    const again = await post(message, channel, "41");
    await f.settled(botId);
    const latest = await page(botId);
    const repeated = latest.messages.findLast((m) => m.recipientId === "channel")!.messengerPost!;
    expect(repeated.destinationKey).toBe(thread);
    expect(repeated.approvalId).toBe(latest.approvals.find((a) => a.turnId === again.turnId)!.id);
    const earlier = await page(botId, latest.cursor, replies[0]!.seq + 1n);
    expect(earlier.messages.at(-1)?.messengerPost).toEqual(replies[0]!.messengerPost);
    const legacy = await page(botId, latest.cursor.replace(/:routine-activity-v\d+:/, ":routine-activity-v2:"));
    expect(legacy.delta).toBe(false);
    expect(legacy.messages.findLast((m) => m.recipientId === "channel")?.messengerPost).toEqual(repeated);

    await post("Post the schedule", otherChannel);
    const other = await pending(botId);
    expect(other.ruleOptions[0]).toMatchObject({ targetId: accountId, toolName: otherChannel });
    await api.deleteBotMessengerRoute({ routeId: route.id });
    await api.answerBotApproval({ approvalId: other.id, approve: true });
    expect((await f.settled(botId)).messages.at(-1)?.text).toMatch(/subscription/i);
    expect(telegram.sent).toHaveLength(before + 3);
  }, 30_000);

  test("replaying a tool call preserves Telegram's refusal or uncertain result without posting again", async () => {
    const { botId } = await subscribe();
    const { turnId } = await f.send(botId, "HOLD:telegram-delivery");
    const invoke = toolInvoker(botId, turnId);

    try {
      expect(
        await eventually(
          async () =>
            f.inputs().some((input) => input.parts.some((part) => part.text?.includes("HOLD:telegram-delivery"))),
          Boolean,
        ),
      ).toBe(true);

      for (const [status, description, expected] of [
        [400, "Bad Request: message to be replied not found", /refused|not sent/i],
        [502, "Bad Gateway", /confirm|unknown|uncertain/i],
      ] as const) {
        const before = telegram.sent.length;

        const callId = crypto.randomUUID();
        const args = { account_id: accountId, channel, reply_to: "41", message: "Thanks for reporting." };
        const send = () => invoke(toolName, args, callId);
        telegram.refuseNextSend(status, description);
        const sending = send();
        await approvePending(botId);
        const result = await sending;
        expect(result).toMatchObject({ isError: true, content: expect.stringMatching(expected) });
        expect(await send()).toMatchObject({ isError: true, content: result.content });
        expect((await f.read(botId)).messages.filter((m) => m.recipientId === "channel")).toEqual([]);
        expect(telegram.sent).toHaveLength(before + 1);
      }
    } finally {
      await f.release("telegram-delivery");
      await f.settled(botId);
    }
  }, 30_000);

  test("a Telegram participant can send a file to Canopy once, and withdrawing it fences the original ID", async () => {
    const { api, core } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");
    const other = await f.add(Provider.CODEX, f.workerId, "full_auto");
    const channel = "-100701";
    const content = "Telegram attachment shared with the owner";
    const bytes = new TextEncoder().encode(content);
    const foreign = (await api.uploadAttachment({ botId: other.id, name: "foreign.txt", data: bytes })).attachment!;
    await api.sendBotMessage({
      botId: other.id,
      attachmentIds: [foreign.id],
      text: "Save this",
      clientRequestId: crypto.randomUUID(),
    });
    await f.settled(other.id);
    await api.saveBotMessengerRoute({
      route: { botId: bot.id, accountId, channelIds: [channel], userIds: ["42"], mentions: true, delivery: "reply" },
    });

    const label = "telegram-canopy-file";
    const sentBefore = telegram.sent.length;
    core.messengers.start();

    const sent = telegram.emit({
      chat: Number(channel),
      from: 42,
      mention: true,
      text: `HOLD:${label}`,
      document: { name: "report.txt", content },
    });

    try {
      const { invoke, files, turnId } = await externalCalls(bot.id, label);
      expect(
        await eventually(
          async () =>
            f
              .inputs()
              .some(({ parts }) => parts.some(({ text }) => text?.includes(`HOLD:${label}`) && text.includes(content))),
          Boolean,
        ),
      ).toBe(true);

      const original = (await files())[0]!.id;
      const deliver = (ids: string[], key?: string) => invoke("message_user", { attachment_ids: ids }, key);

      const ownerMessages = async () =>
        (await f.read(bot.id)).messages.filter(
          (message) => message.recipientId === "user" && message.kind === "message",
        );

      expect(await invoke("message_user", { text: " " })).toMatchObject({
        isError: true,
        content: expect.stringMatching(/provide text or choose a file/i),
      });
      expect(await deliver([original, foreign.id])).toMatchObject({
        isError: true,
        content: expect.stringMatching(/file is unavailable/i),
      });

      const key = crypto.randomUUID();
      expect((await deliver([original], key)).isError).toBe(false);
      expect((await deliver([original], key)).isError).toBe(false);
      const notices = await ownerMessages();
      expect(notices).toMatchObject([
        {
          text: "",
          senderId: bot.id,
          messengerLabel: `Canopy · from Telegram · Team Telegram · channel ${channel} · thread ${sent.messageId}`,
          attachments: [{ name: "report.txt", sizeBytes: BigInt(bytes.length) }],
        },
      ]);
      const copyId = notices[0]!.attachments[0]!.id;
      expect(copyId).not.toBe(original);
      expect((await api.getAttachment({ attachmentId: copyId })).data).toEqual(bytes);

      const edit = telegram.emit({ chat: Number(channel), from: 42, edit: sent.messageId, text: "File withdrawn." });
      expect(await eventually(async () => telegram.acknowledged(edit.updateId), Boolean)).toBe(true);
      expect(await files()).toEqual([{ id: copyId, name: "report.txt" }]);
      expect(await deliver([original])).toMatchObject({
        isError: true,
        content: expect.stringMatching(/file is unavailable/i),
      });
      expect((await api.getAttachment({ attachmentId: copyId })).data).toEqual(bytes);

      const config = (await api.getBot({ botId: bot.id })).bot!.configuration!;
      await api.updateBot({ botId: bot.id, configuration: { ...config, files: false } });
      expect(await invoke("message_user", { text: "Forward the file", attachment_ids: [copyId] })).toMatchObject({
        isError: true,
        content: expect.stringMatching(/unknown field attachment_ids/),
      });
      expect((await invoke("skip_slack_reply", {})).isError).toBe(false);
      await finishTurn(label, turnId);
      expect(await f.query("SELECT id FROM messenger_outbound WHERE turn_id=$1", [turnId])).toEqual([]);
      expect(await ownerMessages()).toHaveLength(1);
      expect(telegram.sent).toHaveLength(sentBefore);
    } finally {
      await f.release(label);
      await core.messengers.stop();
    }
  }, 30_000);

  async function finishTurn(label: string, turnId: string) {
    await f.release(label);
    const completed = () => f.query("SELECT id FROM bot_turns WHERE id=$1 AND status='completed'", [turnId]);
    expect(await eventually(completed, (rows) => rows.length === 1)).toHaveLength(1);
  }

  async function externalCalls(botId: string, label: string) {
    const [turn] = await eventually(
      async () => {
        await f.gw.core.messengers.run((s) => s.dispatch(f.gw.userId, new Date(Date.now() + 4000)));

        return f.query<{ id: string }>(
          `SELECT t.id FROM bot_turns t JOIN bot_harness_turns h ON h.turn_id=t.id
          WHERE t.bot_id=$1 AND t.conversation_id IS NOT NULL AND t.status='running' AND h.outcome IS NULL
          AND ${database === "sqlite" ? "instr" : "strpos"}(t.input, $2)>0`,
          [botId, `HOLD:${label}`],
        );
      },
      (rows) => rows.length === 1,
      10_000,
    );

    expect(turn).toBeDefined();

    const invoke = toolInvoker(botId, turn!.id);

    const files = async () => {
      const reply = await invoke("list_attachments", {});
      expect(reply.isError).toBe(false);

      return Schema.decodeSync(
        Schema.fromJsonString(Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String }))),
      )(reply.content);
    };

    return { invoke, files, turnId: turn!.id };
  }

  test("a Telegram participant shares two files in a Slack thread, and an incomplete receipt is never retried", async () => {
    const { api, core } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");
    const binary = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0xff]);
    const { attachment } = await api.uploadAttachment({ botId: bot.id, name: "trace.zip", data: binary });
    await api.sendBotMessage({ botId: bot.id, attachmentIds: [attachment!.id], clientRequestId: crypto.randomUUID() });
    await f.settled(bot.id);

    const { account } = await api.saveMessengerAccount({
      name: "Release Slack",
      appToken: "xapp-release-fixture",
      botToken: "xoxb-release-fixture",
    });

    const slackChannel = "CRELEASE";
    await api.saveBotMessengerRoute({
      route: {
        botId: bot.id,
        accountId: account!.id,
        channelIds: [slackChannel],
        userIds: ["URELEASE"],
        mentions: true,
        delivery: "notify",
      },
    });
    await api.saveBotMessengerRoute({
      route: { botId: bot.id, accountId, channelIds: ["-100777"], userIds: ["42"], mentions: true, delivery: "notify" },
    });
    const label = "telegram-slack-files";
    const content = "Release notes\nZażółć gęślą jaźń.";
    core.messengers.start();

    const message = telegram.emit({
      chat: -100777,
      from: 42,
      mention: true,
      text: `HOLD:${label}`,
      document: { name: "notes.txt", content },
    });

    try {
      const { invoke, files } = await externalCalls(bot.id, label);
      const sourceFile = (await files()).find((file) => file.name === "notes.txt");
      expect(sourceFile).toBeDefined();
      const target = { account_id: account!.id, channel: slackChannel, reply_to: "1700000000.001234" };
      const ids = [sourceFile!.id, attachment!.id];
      const args = { ...target, attachment_ids: ids, message: "Release artifacts" };
      const post = "post_slack_message";
      const sending = invoke(post, args);
      const card = await pending(bot.id);
      expect(card.fields.find((field) => field.label === "Files")?.value).toMatch(/notes\.txt[\s\S]*trace\.zip/);
      expect(slack.uploads.size).toBe(0);
      await api.answerBotApproval({ approvalId: card.id, approve: true });
      expect(await sending).toMatchObject({ isError: false, content: expect.stringMatching(/Slack/) });
      expect(slack.shared).toHaveLength(1);
      const share = slack.shared[0]!;
      expect(Object.fromEntries(share)).toMatchObject({ channel_id: slackChannel, thread_ts: target.reply_to });
      expect(share.get("blocks") ?? share.get("initial_comment")).toContain(args.message);

      const shared = Schema.decodeSync(
        Schema.fromJsonString(Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String }))),
      )(share.get("files")!);

      expect(shared.map((file) => file.title)).toEqual(["notes.txt", "trace.zip"]);
      expect(shared.map((file) => slack.uploads.get(file.id))).toEqual([new TextEncoder().encode(content), binary]);
      expect(slack.sent).toHaveLength(0);

      const replayId = crypto.randomUUID();
      const retryArgs = { ...args, message: "A separate update" };
      const retry = () => invoke(post, retryArgs, replayId);
      slack.respondToNextShare(Response.json({ ok: true, files: [] }));
      const uncertain = retry();
      await approvePending(bot.id);
      const result = await uncertain;
      expect(result).toMatchObject({ isError: true, content: expect.stringMatching(/could not be confirmed/i) });
      expect(await retry()).toMatchObject({ isError: true, content: result.content });
      expect(slack.uploads.size).toBe(4);
      expect(slack.shared).toHaveLength(2);
      expect((await f.read(bot.id)).messages.filter((m) => m.recipientId === "channel")).toMatchObject([
        { text: args.message, attachments: ids.map((id) => ({ id })) },
      ]);

      const resume = Promise.withResolvers<void>();
      afterUpload = () => (slack.uploads.size === 6 ? resume.promise : Promise.resolve());
      const withheld = invoke(post, args);

      try {
        await approvePending(bot.id);
        expect(
          await eventually(
            async () => slack.uploads.size,
            (count) => count === 6,
          ),
        ).toBe(6);
        const edit = telegram.emit({ chat: -100777, from: 42, edit: message.messageId, text: "File withdrawn." });
        expect(await eventually(async () => telegram.acknowledged(edit.updateId), Boolean)).toBe(true);
      } finally {
        afterUpload = undefined;
        resume.resolve();
      }

      expect(await withheld).toMatchObject({
        isError: true,
        content: expect.stringMatching(/access changed|file.*unavailable/i),
      });
      expect(slack.shared).toHaveLength(2);
    } finally {
      await f.release(label);
      await core.messengers.stop();
    }
  }, 30_000);

  async function editDiscordPost(botId: string, discordAccount: string, invoke: ReturnType<typeof toolInvoker>) {
    const target = { account_id: discordAccount, channel: discordChannel };
    const message = "Build pending\nRelease pending\nOwner <@200000000000000042>";
    const messageId = "300000000000000003";
    const before = discord.sent.length;
    discord.respondToNextSend(Response.json({ id: messageId, channel_id: discordChannel }));
    const post = await invoke("post_discord_message", { ...target, message });
    expect(receipt(post)).toMatchObject({ message_id: messageId, version: 1 });

    const address = { ...target, message_id: messageId };

    async function edit(expected_version: number, find: string, replace: string) {
      const callId = crypto.randomUUID();
      const args = { ...address, expected_version, find, replace };
      const request = () => invoke("edit_discord_message", args, callId);
      const previous = discord.edited.length;
      const editing = request();
      const card = await pending(botId);
      expect(discord.edited).toHaveLength(previous);
      await f.gw.api.answerBotApproval({ approvalId: card.id, approve: true });
      const result = await editing;
      expect(await request()).toMatchObject({ isError: result.isError, content: result.content });

      return result;
    }

    const first = await edit(1, "Build pending", "Build done");
    expect(receipt(first)).toMatchObject({ message_id: messageId, version: 2 });
    // A nearby snowflake rounds to the same JS number, but cannot confirm this edit.
    discord.respondToNextSend(Response.json({ id: "300000000000000004", channel_id: discordChannel }));
    expect(await edit(2, "Release pending", "Release done")).toMatchObject({
      isError: true,
      content: expect.stringMatching(/delivery could not be confirmed/i),
    });
    const retry = { ...address, expected_version: 2, find: "Release pending", replace: "Release done" };
    expect(await invoke("edit_discord_message", retry)).toMatchObject({
      isError: true,
      content: expect.stringMatching(/pending or unconfirmed/i),
    });
    expect(discord.sent).toHaveLength(before + 1);

    const patch = (content: string) => ({
      channel: discordChannel,
      messageId,
      body: { content, allowed_mentions: { parse: [] } },
    });

    expect(discord.edited).toEqual([
      patch("Build done\nRelease pending\nOwner <@200000000000000042>"),
      patch("Build done\nRelease done\nOwner <@200000000000000042>"),
    ]);
  }

  test("a Telegram participant can request approved Discord posts and edits and message the owner", async () => {
    const { api, core } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const { account } = await api.saveMessengerAccount({
      name: "Team Discord",
      provider: "discord",
      botToken: discordToken,
    });

    const discordAccount = account!.id;

    const { route } = await api.saveBotMessengerRoute({
      route: { botId: bot.id, accountId, directMessages: true, userIds: ["42", "43"], delivery: "reply" },
    });

    await api.saveBotMessengerRoute({
      route: {
        botId: bot.id,
        accountId: discordAccount,
        channelIds: [discordChannel],
        userIds: ["200000000000000042"],
        mentions: true,
        delivery: "notify",
      },
    });
    const label = "telegram-discord";
    core.messengers.start();
    telegram.emit({
      chat: 42,
      from: 42,
      text: `HOLD:${label}`,
      document: { name: "diagnostics.txt", content: "Unexpected login failure" },
    });

    try {
      const { invoke, files } = await externalCalls(bot.id, label);
      const destinations = await invoke("list_messenger_destinations", {});
      expect(destinations.isError).toBe(false);
      expect(Schema.decodeSync(Schema.fromJsonString(Schema.Json))(destinations.content)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ account_id: accountId, provider: "telegram", channel: "42", direct: true }),
          expect.objectContaining({
            account_id: discordAccount,
            provider: "discord",
            channel: discordChannel,
            direct: false,
          }),
        ]),
      );
      const foreign = { account_id: accountId, channel: "43", message: "No previous DM from this user." };
      expect(await invoke(toolName, foreign)).toMatchObject({
        isError: true,
        content: expect.stringMatching(/destination|subscription/i),
      });

      const available = await files();
      expect(available).toMatchObject([{ name: "diagnostics.txt" }]);

      const args = {
        account_id: discordAccount,
        channel: discordChannel,
        reply_to: "200000000000000099",
        message: "The issue is fixed.",
        attachment_ids: [available[0]!.id],
      };

      expect(await invoke("post_discord_message", { ...args, reply_to: "2000000.1" })).toMatchObject({
        isError: true,
        content: expect.stringMatching(/message ID/i),
      });
      const callId = crypto.randomUUID();
      const sending = invoke("post_discord_message", args, callId);
      const card = await pending(bot.id);
      expect(card.fields.find((field) => field.label === "Files")?.value).toContain("diagnostics.txt");
      expect(card.ruleOptions).toEqual([
        expect.objectContaining({ kind: "discord_post", targetId: discordAccount, toolName: discordChannel }),
      ]);
      expect(discord.sent).toHaveLength(0);
      await api.answerBotApproval({ approvalId: card.id, approve: true, ruleOptionId: card.ruleOptions[0]!.id });
      const sent = await sending;
      expect(sent).toMatchObject({ isError: false, content: expect.stringMatching(/Posted to Discord/) });
      expect(await invoke("post_discord_message", args, callId)).toMatchObject({
        isError: false,
        content: sent.content,
      });
      expect(discord.sent).toHaveLength(1);
      expect(discord.sent[0]).toMatchObject({
        channel: discordChannel,
        body: {
          content: args.message,
          files: ["files[0]=diagnostics.txt"],
          enforce_nonce: true,
          message_reference: { message_id: args.reply_to, fail_if_not_exists: true },
        },
      });

      for (const [response, expected] of [
        [new Response(null, { status: 404 }), /Discord refused/],
        [Response.json({ id: "300000000000000002", channel_id: "200000000000000002" }), /could not be confirmed/],
      ] as const) {
        const before = discord.sent.length;
        discord.respondToNextSend(response);
        const id = crypto.randomUUID();
        const result = await invoke("post_discord_message", args, id);
        expect(result).toMatchObject({ isError: true, content: expect.stringMatching(expected) });
        expect(await invoke("post_discord_message", args, id)).toMatchObject({
          isError: true,
          content: result.content,
        });
        expect(discord.sent).toHaveLength(before + 1);
      }

      const notice = "I posted the fix to Discord.";
      const noticeId = crypto.randomUUID();
      const notify = () => invoke("message_user", { text: notice }, noticeId);
      expect((await notify()).isError).toBe(false);
      expect((await notify()).isError).toBe(false);

      const notes = await f.query(
        "SELECT recipient_id, sender_id, kind, messenger_label FROM bot_messages WHERE bot_id=$1 AND text=$2",
        [bot.id, notice],
      );

      expect(notes).toEqual([
        { recipient_id: "user", sender_id: bot.id, kind: "message", messenger_label: expect.stringContaining("DM 42") },
      ]);
      expect(await f.query("SELECT delivery FROM bot_channel_routes WHERE id=$1", [route!.id])).toEqual([
        { delivery: "reply" },
      ]);

      const dmMessage = { account_id: accountId, channel: "42", message: "I have an update." };
      const enrolled = invoke(toolName, dmMessage);
      const firstDM = await pending(bot.id);
      expect(firstDM.ruleOptions[0]).toMatchObject({ targetId: accountId, toolName: "42" });
      await api.answerBotApproval({ approvalId: firstDM.id, approve: true });
      expect(await enrolled).toMatchObject({ isError: false, content: expect.stringMatching(/Posted to Telegram/) });
      expect(telegram.sent.at(-1)).toMatchObject({ chat_id: "42", text: dmMessage.message });
      const chat = await f.read(bot.id);
      expect(chat.messages.filter((m) => m.messengerPost)).toMatchObject([
        { text: args.message, messengerPost: { accountName: "Team Discord", approvalId: "" } },
        { text: dmMessage.message, messengerPost: { accountName: "Team Telegram", approvalId: "" } },
      ]);

      await editDiscordPost(bot.id, discordAccount, invoke);
      const before = telegram.sent.length;
      const toDM = invoke(toolName, { ...dmMessage, message: "Second DM" });
      const dm = await pending(bot.id);
      await api.saveBotMessengerRoute({ route: { ...route!, userIds: ["43"] } });
      await api.answerBotApproval({ approvalId: dm.id, approve: true });
      expect((await toDM).isError).toBe(true);
      expect(telegram.sent).toHaveLength(before);
    } finally {
      await f.release(label);
      await core.messengers.stop();
    }
  }, 30_000);

  test("progress posts and replies to another message leave a matching final answer intact", async () => {
    const { core, api } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");
    const channel = "-100888";

    const { route } = await api.saveBotMessengerRoute({
      route: { botId: bot.id, accountId, channelIds: [channel], userIds: ["42"], mentions: true, delivery: "reply" },
    });

    core.messengers.start();

    try {
      for (const mode of ["same", "other-message", "progress", "notify"] as const) {
        if (mode === "notify") await api.saveBotMessengerRoute({ route: { ...route!, delivery: "notify" } });
        const label = `dedup-${mode}`;

        const { messageId } = telegram.emit({
          chat: Number(channel),
          from: 42,
          mention: true,
          text: `HOLD:${label}`,
          ...(mode === "notify" && { document: { name: "result.txt", content: "Reply attachment" } }),
        });

        try {
          const { invoke, files, turnId } = await externalCalls(bot.id, label);
          const before = telegram.sent.length;
          // The held harness emits FIXTURE_OK on completion.
          const text = "FIXTURE_OK";

          if (mode === "notify") {
            const [file] = await files();
            const notice = await invoke("message_user", { text: `  ${text}  `, attachment_ids: [file!.id] });
            expect(notice.isError).toBe(false);
          } else {
            const target = { account_id: accountId, channel };

            const post = invoke(toolName, {
              ...target,
              reply_to: String(mode === "other-message" ? messageId - 1 : messageId),
              message: text,
              ...(mode === "progress" && { tasks: ["Check", "Fix"] }),
            });

            await approvePending(bot.id);
            const posted = receipt(await post);

            if (mode === "progress") {
              const message_id = String(telegram.receipts.at(-1)!.message_id);
              expect(posted).toMatchObject({ message_id, version: 1 });

              const edit = invoke("edit_telegram_message", {
                ...target,
                message_id,
                expected_version: 1,
                updates: [{ item: 1, status: "completed" }],
              });

              await approvePending(bot.id);
              expect(receipt(await edit)).toMatchObject({ message_id, version: 2 });
              expect(telegram.sent.at(-1)).toMatchObject({ method: "editMessageText", message_id: Number(message_id) });
            }
          }

          await finishTurn(label, turnId);
          const queued = await f.query("SELECT thread_id,text FROM messenger_outbound WHERE turn_id=$1", [turnId]);
          const autoReply = mode === "other-message" || mode === "progress";
          expect(queued).toEqual(autoReply ? [{ thread_id: String(messageId), text }] : []);

          if (mode === "progress") {
            const reply = { method: "sendMessage", chat_id: channel, reply_parameters: { message_id: messageId } };
            const updated = `${text} · 1/2\n✅ Check\n☐ Fix`;

            const delivered = await eventually(
              () => f.query("SELECT message_id FROM messenger_outbound WHERE turn_id=$1 AND status='sent'", [turnId]),
              (rows) => rows.length === 1,
            );

            expect(delivered).toEqual([{ message_id: String(telegram.receipts.at(-1)!.message_id) }]);
            expect(telegram.sent).toHaveLength(before + 3);
            expect(telegram.sent.slice(before)).toMatchObject([
              { ...reply, text: `${text} · 0/2\n☐ Check\n☐ Fix` },
              { method: "editMessageText", chat_id: channel, text: updated },
              { ...reply, text },
            ]);
            const posts = (await f.read(bot.id)).messages.filter((m) => m.recipientId === "channel");
            expect(posts.slice(-2)).toMatchObject([{ text: updated }, { text }]);
          }

          if (mode === "other-message") {
            const posts = await eventually(
              async () => (await f.read(bot.id)).messages.filter((m) => m.recipientId === "channel"),
              (rows) => rows.length === 3,
            );

            expect(posts).toHaveLength(3);
            expect(posts[2]?.messengerPost).toMatchObject({ approvalId: "", accountName: "Team Telegram" });
            expect(posts[2]!.messengerPost!.destinationKey).not.toBe(posts[1]!.messengerPost!.destinationKey);
          }

          if (mode === "notify") {
            expect(
              await f.query("SELECT id FROM bot_messages WHERE bot_id=$1 AND recipient_id='user' AND text=$2", [
                bot.id,
                text,
              ]),
            ).toHaveLength(1);
          }
        } finally {
          await f.release(label);
        }
      }
    } finally {
      await core.messengers.stop();
    }
  }, 30_000);
});
