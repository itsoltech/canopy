import { expect, test } from "bun:test";
import { CommandSchema, Provider } from "@canopy/contracts";
import { fromBinary } from "@bufbuild/protobuf";
import { memoryFor } from "../../apps/gateway/src/memory/store.ts";
import { fakeConnector } from "./support/connector.ts";
import { botTestDatabases, harnessBotsFor } from "./support/harness-bots.ts";
import { eventually } from "./support/gateway.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

test.each(botTestDatabases)(
  "[%s] an isolated exchange loses recalled owner memory when its sender is archived before delivery",
  async (database) => {
    const f = await harnessBotsFor(database);

    try {
      const { api, core, runtime, userId } = f.gw;
      const recipient = await f.add(Provider.CODEX);
      const sender = await f.add(Provider.CODEX);
      const marker = "Private export ledger";
      await api.updateBot({
        botId: recipient.id,
        configuration: { ...recipient.configuration!, trustedRunPermissions: true },
      });
      await memoryFor(runtime).save(
        userId,
        { kind: "bot", botId: recipient.id },
        {
          title: "Export procedure",
          body: marker,
          pinned: true,
        },
      );

      await core.bots.stop();
      await f.disconnect();
      const { turnId } = await f.send(sender.id, "Ask about the export.");
      const source = (await core.bots.run((s) => s.claim(userId)))!;
      expect(source.id).toBe(turnId);

      const call = await core.bots.run((s) =>
        s.planCall(
          source,
          "delegate",
          { name: "send_bot_message", source: "platform", parameters: {}, description: "" },
          {
            bot_id: recipient.id,
            text: "Check the export.",
          },
        ),
      );

      await core.bots.run((s) => s.sendToBot(userId, source, call));
      await core.bots.run((s) => s.finish(source, "completed", ""));
      core.bots.start();

      const commands = () =>
        f.query<{ id: string; payload: Uint8Array; status: string; turn_status: string }>(
          `SELECT c.id,c.payload,c.status,t.status AS turn_status FROM bot_turns t JOIN bot_harness_turns h ON h.turn_id=t.id
       JOIN worker_commands c ON c.id=h.command_id WHERE t.bot_id=$1 AND t.exchange_id=$2`,
          [recipient.id, call.id],
        );

      const [queued] = await eventually(commands, (rows) => rows[0]?.status === "pending");

      if (!queued) throw new Error("Missing queued exchange command");
      const original = fromBinary(CommandSchema, queued.payload).kind;

      if (original.case !== "runBotTurn") throw new Error("Expected a bot turn");
      expect(original.value.sharedSession).toBeUndefined();
      expect(original.value.memoryContext).toContain(marker);

      await api.archiveBot({ botId: sender.id });
      await f.reconnect();
      const [replacement] = await eventually(commands, (rows) => rows[0]?.turn_status === "completed", 10_000);
      expect(replacement?.turn_status).toBe("completed");
      expect(replacement?.id).not.toBe(queued.id);
      const current = fromBinary(CommandSchema, replacement!.payload).kind;

      if (current.case !== "runBotTurn") throw new Error("Expected a replacement bot turn");
      expect(current.value.memoryContext).toBe("");
      const runs = f.inputs().filter((r) => r.parts.some((p) => p.text?.includes("Check the export.")));
      expect(runs).toHaveLength(1);
      expect(runs[0]!.parts.map((p) => p.text).join(" ")).not.toContain(marker);
    } finally {
      await f.close();
    }
  },
  30_000,
);

test.each(botTestDatabases)(
  "[%s] an author removed while the worker is offline leaves neither a retried DM nor stale shared context",
  async (database) => {
    const telegram = telegramMessengerFixture();
    // The outbox uses database time for new rows. Keep this controlled delivery clock ahead of fixture startup.
    let now = Date.now() + 60_000;

    const f = await harnessBotsFor(database, {
      messengerTransport: telegram.transport,
      botClock: () => new Date(now),
    });

    try {
      const bot = await f.add(Provider.CODEX);

      const account = (
        await f.gw.api.saveMessengerAccount({ name: "Telegram", provider: "telegram", botToken: telegramToken })
      ).account!;

      const route = (
        await f.gw.api.saveBotMessengerRoute({
          route: {
            botId: bot.id,
            accountId: account.id,
            directMessages: true,
            mentions: false,
            userIds: ["42", "43"],
            delivery: "reply",
          },
        })
      ).route!;

      f.gw.core.messengers.start();
      telegram.refuseNextSend(429, "Too Many Requests", 12);
      const revoked = "from the removed participant";
      const inbound = telegram.emit({ chat: 42, from: 42, text: revoked });
      expect(await eventually(async () => telegram.acknowledged(inbound.updateId), Boolean)).toBe(true);
      now += 4000;
      await f.gw.core.messengers.tick();

      const [retry] = await eventually(
        () =>
          f.query<{ id: string }>(`SELECT id FROM messenger_outbound
      WHERE status='pending' AND lease_token IS NOT NULL`),
        (rows) => rows.length === 1,
      );

      expect(retry).toBeDefined();
      expect(telegram.sent).toHaveLength(1);
      await f.disconnect();

      const { turnId } = await f.send(bot.id, "continue in Canopy");

      const [pending] = await eventually(
        () =>
          f.query<{ id: string; payload: Uint8Array }>(
            `SELECT c.id,c.payload FROM worker_commands c
      JOIN bot_harness_turns h ON c.id=h.command_id WHERE h.turn_id=$1 AND c.status='pending' AND c.delivered_epoch IS NULL`,
            [turnId],
          ),
        (rows) => rows.length === 1,
      );

      const stale = fromBinary(CommandSchema, pending!.payload).kind;

      if (stale.case !== "runBotTurn") throw new Error("Missing durable bot command");
      expect(stale.value.historyJson).toContain(revoked);
      await f.gw.api.saveBotMessengerRoute({ route: { ...route, userIds: ["43"] } });
      now += 14_000;
      await f.gw.core.messengers.tick();
      await f.reconnect();

      const answers = await eventually(
        () =>
          f.query<{ text: string }>("SELECT text FROM bot_messages WHERE turn_id=$1 AND message_key='answer'", [
            turnId,
          ]),
        (rows) => rows.length > 0,
      );

      expect(answers).toEqual([{ text: "FIXTURE_OK" }]);
      const runs = f.inputs().filter((r) => r.parts.some((p) => p.text?.includes("continue in Canopy")));
      expect(runs).toHaveLength(1);
      expect(runs[0]!.parts.map((part) => part.text).join(" ")).not.toContain(revoked);
      const sessions = f.records().filter((r) => r.event === "turn" && r.home.includes(`/bots/${bot.id}/`));
      expect(sessions).toHaveLength(2);
      expect(sessions[1]!.session).not.toBe(sessions[0]!.session);
      expect(
        (
          await f.query<{ error: string }>("SELECT result->>'errorCode' AS error FROM worker_commands WHERE id=$1", [
            pending!.id,
          ])
        )[0]?.error,
      ).toBe("BOT_HISTORY_CHANGED");
      expect(
        await eventually(
          () => f.query<{ status: string }>("SELECT status FROM messenger_outbound WHERE id=$1", [retry!.id]),
          (rows) => rows[0]?.status === "failed",
        ),
      ).toEqual([{ status: "failed" }]);
      expect(telegram.sent).toHaveLength(1);
    } finally {
      await f.close();
      await telegram.close();
    }
  },
  30_000,
);

test.each(botTestDatabases)(
  "[%s] replacing a connector account while offline refreshes the command and native session with unchanged tools",
  async (database) => {
    const prior = fakeConnector();
    const next = fakeConnector();
    const f = await harnessBotsFor(database);

    try {
      const bot = await f.add(Provider.CODEX);
      const name = "Notes";

      const saved = (
        await f.gw.api.saveConnectorAccount({ connectorType: "custom", name, url: prior.url, token: prior.secret })
      ).account!;

      await f.gw.api.setConnectorAccess({ accountId: saved.id, botIds: [bot.id], expectedRevision: saved.revision });
      const tested = await f.gw.api.testConnector({ accountId: saved.id });
      await f.send(bot.id, "First message");
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");
      await f.disconnect();
      const { turnId } = await f.send(bot.id, "Second message");

      const [waiting] = await eventually(
        () =>
          f.query<{ id: string }>(
            `SELECT c.id FROM worker_commands c
      JOIN bot_harness_turns h ON c.id=h.command_id WHERE h.turn_id=$1 AND c.status='pending'`,
            [turnId],
          ),
        (rows) => rows.length === 1,
      );

      expect(waiting).toBeDefined();
      await f.gw.api.saveConnectorAccount({
        id: saved.id,
        connectorType: "custom",
        name,
        url: next.url,
        token: next.secret,
        replaceCredentials: true,
        expectedRevision: tested.account!.revision,
      });
      expect((await f.gw.api.testConnector({ accountId: saved.id })).tools.map((t) => t.name)).toEqual(
        tested.tools.map((t) => t.name),
      );
      await f.reconnect();
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");

      const [command] = await f.query<{ command_id: string }>(
        "SELECT command_id FROM bot_harness_turns WHERE turn_id=$1",
        [turnId],
      );

      expect(command?.command_id).toBeDefined();
      expect(command?.command_id).not.toBe(waiting!.id);

      const sessions = f
        .records()
        .filter((r) => r.event === "turn" && r.home.includes(`/bots/${bot.id}/`))
        .map((r) => r.session);

      expect(sessions).toHaveLength(2);
      expect(sessions[1]).not.toBe(sessions[0]);
    } finally {
      await f.close();
      await prior.close();
      await next.close();
    }
  },
  30_000,
);
