import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentToolCallSchema, Provider } from "@canopy/contracts";
import { Schema } from "effect";
import type { JsonObject } from "@canopy/domain";
import { dockerAvailable } from "@canopy/db/testing";
import { discordChannel, discordMessengerFixture, discordToken } from "./support/discord-messenger.ts";
import { eventually } from "./support/gateway.ts";
import { harnessBots, type HarnessBots } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

describe.skipIf(!dockerAvailable)("posts to subscribed messengers", () => {
  const toolName = "post_telegram_message";
  const channel = "-100200";
  const otherChannel = "-100201";
  let telegram: ReturnType<typeof telegramMessengerFixture>;
  let discord: ReturnType<typeof discordMessengerFixture>;
  let f: HarnessBots;
  let accountId: string;

  beforeAll(async () => {
    telegram = telegramMessengerFixture();
    discord = discordMessengerFixture();
    f = await harnessBots({ messengerTransport: { ...telegram.transport, ...discord.transport } });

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
  });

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

    if (!card) throw new Error("Expected a pending Telegram post approval");

    return card;
  }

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
    expect((await f.read(botId)).messages.filter((m) => m.recipientId === "channel")).toMatchObject([
      {
        senderId: botId,
        text: message,
        messengerLabel: "Telegram · Team Telegram · channel -100200 · thread 41",
      },
    ]);
    expect(telegram.sent).toHaveLength(before + 1);
    const sent = telegram.sent[before]!;
    expect(sent).toMatchObject({ method: "sendMessage", chat_id: channel, text: message });
    expect(sent).not.toHaveProperty("parse_mode");
    expect(sent["reply_parameters"]).toEqual({ message_id: 41 });
    expect(await f.query("SELECT result FROM bot_tool_calls WHERE turn_id=$1", [turnId])).toEqual([
      {
        result: expect.objectContaining({
          channel_id: channel,
          message_id: String(telegram.receipts.at(-1)!.message_id),
          confirmation: expect.stringContaining("Telegram"),
        }),
      },
    ]);

    const fullMessage = "x".repeat(4096);
    await post(fullMessage);
    expect((await f.settled(botId)).approvals.at(-1)?.allowedByRule?.id).toBe(rule.id);
    expect(telegram.sent).toHaveLength(before + 2);
    expect(telegram.sent.at(-1)).toMatchObject({ chat_id: channel, text: fullMessage });
    expect(telegram.sent.at(-1)).not.toHaveProperty("reply_parameters");

    await post("Post the schedule", otherChannel);
    const other = await pending(botId);
    expect(other.ruleOptions[0]).toMatchObject({ targetId: accountId, toolName: otherChannel });
    await api.deleteBotMessengerRoute({ routeId: route.id });
    await api.answerBotApproval({ approvalId: other.id, approve: true });
    expect((await f.settled(botId)).messages.at(-1)?.text).toMatch(/subscription/i);
    expect(telegram.sent).toHaveLength(before + 2);
  }, 30_000);

  test("replaying a tool call preserves Telegram's refusal or uncertain result without posting again", async () => {
    const { botId } = await subscribe();
    const { turnId } = await f.send(botId, "HOLD:telegram-delivery");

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

        const call = create(AgentToolCallSchema, {
          callId: crypto.randomUUID(),
          botId,
          threadId: botId,
          turnId,
          toolName,
          argumentsJson: JSON.stringify({
            account_id: accountId,
            channel,
            reply_to: "41",
            message: "Thanks for reporting.",
          }),
        });

        const send = () => f.gw.core.bots.harnessTools.handle(call, f.workerId);
        telegram.refuseNextSend(status, description);
        const sending = send();
        const card = await pending(botId);
        await f.gw.api.answerBotApproval({ approvalId: card.id, approve: true });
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

  async function externalCalls(botId: string, label: string) {
    const [turn] = await eventually(
      async () => {
        await f.gw.core.messengers.run((s) => s.dispatch(f.gw.userId, new Date(Date.now() + 4000)));

        return f.query<{ id: string }>(
          `SELECT t.id FROM bot_turns t JOIN bot_harness_turns h ON h.turn_id=t.id
          WHERE t.bot_id=$1 AND t.conversation_id IS NOT NULL AND t.status='running' AND h.outcome IS NULL
          AND strpos(t.input, $2)>0`,
          [botId, `HOLD:${label}`],
        );
      },
      (rows) => rows.length === 1,
      10_000,
    );

    expect(turn).toBeDefined();

    const invoke = (toolName: string, args: JsonObject, callId: string = crypto.randomUUID()) =>
      f.gw.core.bots.harnessTools.handle(
        create(AgentToolCallSchema, {
          callId,
          botId,
          threadId: botId,
          turnId: turn!.id,
          toolName,
          argumentsJson: JSON.stringify(args),
        }),
        f.workerId,
      );

    return { invoke, turnId: turn!.id };
  }

  test("a Telegram participant can request an approved Discord reply and deliberately message the owner", async () => {
    const { api, core } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const { account } = await api.saveMessengerAccount({
      name: "Team Discord",
      provider: "discord",
      botToken: discordToken,
    });

    const discordAccount = account!.id;

    const { route } = await api.saveBotMessengerRoute({
      route: {
        botId: bot.id,
        accountId,
        directMessages: true,
        userIds: ["42", "43"],
        delivery: "reply",
      },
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
    telegram.emit({ chat: 42, from: 42, text: `HOLD:${label}` });

    try {
      const { invoke } = await externalCalls(bot.id, label);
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

      const args = {
        account_id: discordAccount,
        channel: discordChannel,
        reply_to: "200000000000000099",
        message: "The issue is fixed.",
      };

      expect(await invoke("post_discord_message", { ...args, reply_to: "2000000.1" })).toMatchObject({
        isError: true,
        content: expect.stringMatching(/message ID/i),
      });
      const callId = crypto.randomUUID();
      const sending = invoke("post_discord_message", args, callId);
      const card = await pending(bot.id);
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

  test("a matching final answer is delivered once, while an explicit reply to a different message leaves the source reply intact", async () => {
    const { core, api } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");
    const channel = "-100888";

    const { route } = await api.saveBotMessengerRoute({
      route: { botId: bot.id, accountId, channelIds: [channel], userIds: ["42"], mentions: true, delivery: "reply" },
    });

    core.messengers.start();

    try {
      for (const mode of ["same", "other-message", "notify"] as const) {
        if (mode === "notify") await api.saveBotMessengerRoute({ route: { ...route!, delivery: "notify" } });
        const label = `dedup-${mode}`;
        const { messageId } = telegram.emit({ chat: Number(channel), from: 42, mention: true, text: `HOLD:${label}` });

        try {
          const { invoke, turnId } = await externalCalls(bot.id, label);
          // The held harness emits FIXTURE_OK on completion.
          const text = "FIXTURE_OK";

          if (mode === "notify") expect((await invoke("message_user", { text })).isError).toBe(false);
          else {
            const post = invoke(toolName, {
              account_id: accountId,
              channel,
              reply_to: String(mode === "same" ? messageId : messageId - 1),
              message: text,
            });

            const card = await pending(bot.id);
            await api.answerBotApproval({ approvalId: card.id, approve: true });
            expect((await post).isError).toBe(false);
          }

          await f.release(label);
          expect(
            await eventually(
              () => f.query("SELECT id FROM bot_turns WHERE id=$1 AND status='completed'", [turnId]),
              (rows) => rows.length === 1,
            ),
          ).toHaveLength(1);
          const queued = await f.query("SELECT thread_id,text FROM messenger_outbound WHERE turn_id=$1", [turnId]);
          expect(queued).toEqual(mode === "other-message" ? [{ thread_id: String(messageId), text }] : []);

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
