import { expect, test } from "bun:test";
import { messengerHeader } from "@canopy/domain/bot-chat";
import { Provider, type ui } from "@canopy/contracts";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases, harnessBotsFor } from "./support/harness-bots.ts";
import { slackMessengerFixture } from "./support/slack-messenger.ts";

type HarnessBots = Awaited<ReturnType<typeof harnessBotsFor>>;

const planRetry = '<@UAPP> TOOL:plan_slack_reply_retry\nARGS:{"delay_minutes":5}';

async function delayedReply(
  f: HarnessBots,
  slack: ReturnType<typeof slackMessengerFixture>,
  botId: string,
  advance: (milliseconds: number) => void,
) {
  slack.refuseNextSend("not_in_channel");
  slack.emit("access", planRetry, "450.1", "450.1");
  expect(await eventually(async () => slack.acknowledged.has("access"), Boolean)).toBe(true);
  advance(4000);
  await f.gw.core.messengers.tick();

  const notices = () =>
    f.read(botId).then((chat) => chat.messages.filter((m) => m.text.includes("retries once in 5 min")));

  expect(await eventually(notices, (rows) => rows.length > 0)).toHaveLength(1);
  const attempts = () => slack.sent.filter((fields) => fields.get("thread_ts") === "450.1");
  expect(attempts()).toHaveLength(1);
  const status = () => f.query<{ status: string }>("SELECT status FROM messenger_outbound WHERE thread_id='450.1'");

  expect(await status()).toEqual([{ status: "pending" }]);
  // Advancing beyond the account lease forces a new session to pick up the saved reply.
  advance(300_000);
  await f.gw.core.messengers.tick();
  expect(await eventually(status, (rows) => rows[0]?.status === "sent")).toEqual([{ status: "sent" }]);
  expect(attempts()).toHaveLength(2);
  expect(attempts()[1]!.toString()).toBe(attempts()[0]!.toString());
  const chat = await f.read(botId);
  expect(
    chat.messages.filter((m) => m.recipientId === "channel" && m.messengerLabel.endsWith("thread 450.1")),
  ).toHaveLength(1);
}

async function refusedMessage(
  f: HarnessBots,
  slack: ReturnType<typeof slackMessengerFixture>,
  botId: string,
  advance: () => void,
  named: boolean,
) {
  slack.refuseNextSend("msg_too_long");
  slack.emit("event-refused", planRetry, "300.1", "300.1");
  expect(await eventually(async () => slack.acknowledged.has("event-refused"), Boolean)).toBe(true);
  advance();
  await f.gw.core.messengers.tick();

  const notices = await eventually(
    () => f.read(botId),
    (r) => r.messages.some((m) => m.text.includes("Shorten the message and try again.")),
  );

  expect(notices.messages.some((m) => m.text.includes("Shorten the message and try again."))).toBe(true);
  expect(notices.messages.some((m) => m.recipientId === "channel" && m.messengerLabel.endsWith("thread 300.1"))).toBe(
    false,
  );
  slack.emit("event-after-refused", "<@UAPP> another question", "400.1", "400.1");
  expect(await eventually(async () => slack.acknowledged.has("event-after-refused"), Boolean)).toBe(true);
  advance();
  await f.gw.core.messengers.tick();
  expect(
    await eventually(
      async () => slack.sent.length,
      (n) => n === 5,
    ),
  ).toBe(5);
  expect(slack.sent.at(-1)!.get("thread_ts")).toBe("400.1");
  expect(
    await eventually(
      async () => f.query<{ status: string }>("SELECT status FROM messenger_outbound WHERE thread_id='400.1'"),
      (r) => r[0]?.status === "sent",
    ),
  ).toEqual([{ status: "sent" }]);
  const chat = await f.read(botId);
  expect(chat.messages).toContainEqual(
    expect.objectContaining({
      senderId: botId,
      recipientId: "channel",
      text: "FIXTURE_OK",
      messengerLabel: named
        ? "Slack · Fixture Slack · #general · thread 400.1"
        : "Slack · Fixture Slack · channel CGENERAL · thread 400.1",
    }),
  );
}

async function changedInstructions(
  f: HarnessBots,
  slack: ReturnType<typeof slackMessengerFixture>,
  route: ui.BotMessengerRoute,
  advance: () => void,
) {
  const before = f.records().findLast((r) => r.event === "turn" && r.home.includes("/shared/"))!;
  await f.gw.api.saveBotMessengerRoute({ route: { ...route, instructions: "Answer with the revised instructions." } });
  slack.emit("event-revised", "Continue after the instruction change", "100.4", "100.1");
  expect(await eventually(async () => slack.acknowledged.has("event-revised"), Boolean)).toBe(true);
  advance();
  await f.gw.core.messengers.tick();
  expect(
    await eventually(
      async () => slack.sent.length,
      (n) => n === 2,
    ),
  ).toBe(2);
  const after = f.records().findLast((r) => r.event === "turn" && r.home.includes("/shared/"))!;

  expect(after.home).toBe(before.home);
  expect(after.session).toBe(before.session);
  expect(
    f
      .inputs()
      .at(-1)!
      .parts.map((p) => p.text ?? "")
      .join("\n"),
  ).toContain("Continue after the instruction change");
}

test.each(botTestDatabases)(
  "[%s] Socket Mode buffers messages, steers a live harness and resumes the same provider conversation across sources",
  async (database) => {
    const names = Promise.withResolvers<void>();
    const slack = slackMessengerFixture("channel", names.promise);
    let clockOffset = 0;

    const f = await harnessBotsFor(database, {
      messengerTransport: slack.transport,
      botClock: () => new Date(Date.now() + clockOffset),
    });

    try {
      const bot = await f.add(Provider.CODEX);
      await f.send(bot.id, "PRIVATE_OWNER_CONTEXT");
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");

      const account = (
        await f.gw.api.saveMessengerAccount({
          name: "Fixture Slack",
          appToken: "xapp-fixture",
          botToken: "xoxb-fixture",
        })
      ).account!;

      const route = (
        await f.gw.api.saveBotMessengerRoute({
          route: {
            botId: bot.id,
            accountId: account.id,
            channelIds: ["CGENERAL"],
            userIds: ["UOWNER"],
            directMessages: false,
            mentions: true,
            channelContext: false,
            observe: false,
            delivery: "reply",
            instructions: "Answer the conversation.",
          },
        })
      ).route!;

      const accountConnected = async () =>
        (await f.gw.api.listMessengerAccounts({})).accounts.some(
          (a) => a.id === account.id && a.status === "connected",
        );

      f.gw.core.messengers.start();
      expect(await eventually(accountConnected, Boolean)).toBe(true);

      const modules = async (enabled: string[]) =>
        f.gw.api.updateUserSettings({
          expectedVersion: (await f.gw.api.getSettings({})).user!.version,
          modules: { enabled },
        });

      await modules(["threads"]);
      expect(
        await eventually(
          async () => slack.connected(),
          (count) => count === 0,
        ),
      ).toBe(0);
      slack.emit("while-off", "<@UAPP> dropped", "90.1");
      await modules(["bots", "threads"]);
      expect(
        await eventually(
          async () => slack.connected(),
          (count) => count === 1,
        ),
      ).toBe(1);
      // The server's open callback runs before the gateway commits its Socket Mode Hello.
      expect(await eventually(accountConnected, Boolean)).toBe(true);
      expect(await f.query("SELECT id FROM bot_channel_messages WHERE source_message_id='90.1'")).toEqual([]);

      slack.emit("event-1", "<@UAPP> HOLD:messenger check login", "100.1");
      slack.emit("event-2", "on production", "100.2");
      await eventually(
        async () => slack.acknowledged.size,
        (n) => n === 2,
      );
      expect(slack.acknowledged.size).toBe(2);
      expect(f.inputs()).toHaveLength(1);
      clockOffset += 4000;
      await f.gw.core.messengers.tick();
      await eventually(
        async () => f.inputs(),
        (r) => r.some((i) => i.parts.some((p) => p.text?.includes("HOLD:messenger"))),
        10_000,
      );

      const initial = f
        .inputs()
        .at(-1)!
        .parts.map((p) => p.text ?? "")
        .join("\n");

      expect(initial).toContain("HOLD:messenger");
      expect(initial).toContain("on production");
      expect(initial).toContain('"channel_id":"CGENERAL"');

      const sharedSessions = () =>
        f
          .records()
          .filter((r) => r.event === "turn" && r.home.includes(`/bots/${bot.id}/`))
          .map((r) => r.session);

      // The fixture records input before it appends the turn's session.
      const initialSessions = await eventually(
        async () => sharedSessions(),
        (sessions) => sessions.length >= 2,
      );

      expect(initialSessions).toHaveLength(2);
      expect(new Set(initialSessions).size).toBe(1);

      const page = (cursor: string) => f.gw.core.bots.run((s) => s.conversation(f.gw.userId, bot.id, cursor));
      const firstPage = await page("");
      expect(firstPage.messages.find((m) => m.senderId === "channel")?.messengerLabel).toBe(
        "UOWNER · Slack · Fixture Slack · channel CGENERAL · thread 100.1",
      );
      names.resolve();

      if (database === "sqlite") {
        const update = await eventually(
          () => page(firstPage.cursor),
          (delta) => delta.messages.some((m) => m.messengerLabel.includes("#general")),
        );

        expect(update.delta).toBe(true);
        const label = update.messages.find((m) => m.senderId === "channel")?.messengerLabel;
        expect(messengerHeader("received", label)).toMatchObject({
          author: "Ana Ruiz",
          context: "Ana Ruiz · Fixture Slack · #general",
        });
        expect(initial).not.toContain("Ana Ruiz");
      }

      const active = await f.read(bot.id);
      const listed = async () => (await f.gw.api.listBots({})).bots.find((row) => row.id === bot.id);

      expect(active.working).toBe(false);
      expect(await eventually(listed, (row) => row?.executing === true)).toMatchObject({ executing: true });
      expect(active.statusLine).toContain("Slack");
      expect(active.streamingText).toBe("");
      expect(active.messages.filter((m) => m.senderId === "channel").map((m) => m.text)).toEqual([
        expect.stringContaining("HOLD:messenger"),
        "on production",
      ]);

      slack.emit("event-3", "Only Safari is affected", "100.3");
      await eventually(async () => slack.acknowledged.has("event-3"), Boolean);
      clockOffset += 4000;
      await f.gw.core.messengers.tick();
      await eventually(
        async () => f.records(),
        (r) => r.some((p) => p.event === "turn/steer"),
      );

      const consumed = await eventually(
        () => f.query<{ state: string }>("SELECT state FROM bot_channel_messages WHERE source_message_id='100.3'"),
        (r) => r[0]?.state === "consumed",
      );

      expect(consumed[0]?.state).toBe("consumed");
      expect(
        f
          .inputs()
          .at(-1)!
          .parts.some((p) => p.text?.includes("Only Safari")),
      ).toBe(true);

      const turns = await f.query<{ count: string }>(
        "SELECT CAST(count(*) AS TEXT) AS count FROM bot_turns WHERE conversation_id IS NOT NULL",
      );

      expect(turns[0]?.count).toBe("1");

      const privateFollowup = await f.send(bot.id, "PRIVATE_FOLLOWUP_WHILE_SLACK_IS_RUNNING");
      expect(
        await f.query("SELECT status, steer_target_id FROM bot_turns WHERE id = $1", [privateFollowup.turnId]),
      ).toEqual([{ status: "queued", steer_target_id: null }]);
      await f.release("messenger");
      await eventually(
        async () => slack.sent.length,
        (n) => n === 1,
      );
      expect(slack.sent[0]!.get("thread_ts")).toBe("100.1");
      expect(slack.sent[0]!.get("text")).toContain("FIXTURE_OK");
      const privateChat = await f.settled(bot.id);

      expect(await listed()).toMatchObject({ executing: false });
      expect(privateChat.messages.some((m) => m.text === "PRIVATE_FOLLOWUP_WHILE_SLACK_IS_RUNNING")).toBe(true);
      expect(privateChat.messages.filter((m) => m.senderId === "channel").map((m) => m.text)).toEqual([
        expect.stringContaining("HOLD:messenger"),
        "on production",
        "Only Safari is affected",
      ]);

      await changedInstructions(f, slack, route, () => {
        clockOffset += 4000;
      });

      slack.emit("event-4", "<@UAPP> a separate question", "200.1", "200.1");
      await eventually(async () => slack.acknowledged.has("event-4"), Boolean);
      clockOffset += 4000;
      await f.gw.core.messengers.tick();
      await eventually(
        async () => slack.sent.length,
        (n) => n === 3,
      );

      const separate = f
        .inputs()
        .at(-1)!
        .parts.map((p) => p.text ?? "")
        .join("\n");

      expect(separate).toContain("a separate question");
      expect(separate).toContain('"thread_id":"200.1"');
      expect(new Set(sharedSessions()).size).toBe(1);
      await refusedMessage(
        f,
        slack,
        bot.id,
        () => {
          clockOffset += 4000;
        },
        database === "sqlite",
      );

      await delayedReply(f, slack, bot.id, (ms) => {
        clockOffset += ms;
      });

      slack.emit("event-revoked", "<@UAPP> HOLD:revoked another active request", "500.1", "500.1");
      expect(await eventually(async () => slack.acknowledged.has("event-revoked"), Boolean)).toBe(true);
      clockOffset += 4000;
      await f.gw.core.messengers.tick();
      expect(await eventually(listed, (row) => row?.executing === true)).toMatchObject({ executing: true });

      const held = (
        await f.query<{ id: string }>("SELECT id FROM bot_turns WHERE bot_id=$1 AND status='running'", [bot.id])
      )[0]!;

      await f.gw.api.saveBotMessengerRoute({ route: { ...route, channelIds: ["COTHER"] } });
      expect(await listed()).toMatchObject({ executing: false });
      expect(await f.query("SELECT status FROM bot_turns WHERE id=$1", [held.id])).toEqual([{ status: "running" }]);
      await f.release("revoked");
      const settled = (status: string) => ["failed", "interrupted"].includes(status);

      const [stopped] = await eventually(
        () => f.query<{ status: string }>("SELECT status FROM bot_turns WHERE id=$1", [held.id]),
        ([turn]) => !!turn && settled(turn.status),
      );

      expect(stopped && settled(stopped.status)).toBe(true);
    } finally {
      names.resolve();
      await f.close();
      await slack.close();
    }
  },
  60_000,
);
