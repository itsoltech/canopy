import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentToolCallSchema, Provider } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases, harnessBotsFor } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

type Fixture = Awaited<ReturnType<typeof harnessBotsFor>>;

const name = "read_conversation_history";
const heldInput = 'TOOL:ask_user\nARGS:{"question":"Continue testing?"}';

const parse = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      messages: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          turn_id: Schema.String,
          role: Schema.String,
          text: Schema.String,
          text_truncated: Schema.Boolean,
          created_at: Schema.String,
          source: Schema.JsonObject,
          attachments: Schema.Array(Schema.JsonObject),
        }),
      ),
      page: Schema.Struct({
        next_before: Schema.NullOr(Schema.String),
        next_offset: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      }),
    }),
  ),
);

async function pending(f: Fixture, botId: string) {
  const chat = await eventually(
    () => f.read(botId),
    (value) => value.approvals.some((approval) => approval.status === "pending"),
  );

  const card = chat.approvals.find((approval) => approval.status === "pending");

  if (!card) throw new Error("Missing live tool request");

  return card;
}

function callHistory(
  f: Fixture,
  botId: string,
  turnId: string,
  args: JsonObject,
  callId: string = crypto.randomUUID(),
) {
  return f.gw.core.bots.harnessTools.handle(
    create(AgentToolCallSchema, {
      callId,
      threadId: botId,
      botId,
      turnId,
      toolName: name,
      argumentsJson: JSON.stringify(args),
    }),
    f.workerId,
  );
}

function historyResult(result: Awaited<ReturnType<typeof callHistory>>) {
  if (result.isError) throw new Error(result.content);

  return parse(result.resultJson);
}

test.each(botTestDatabases)(
  "[%s] conversation history seeks past a newer match and returns the old match with its attachment",
  async (database) => {
    const f = await harnessBotsFor(database);

    try {
      const bot = await f.add(Provider.CODEX, f.workerId, "always");
      const data = new TextEncoder().encode("An attachment with an independent identity");
      const { attachment } = await f.gw.api.uploadAttachment({ name: "notes.txt", data });
      const phrase = "ŻÓŁTA NOTATKA";
      const old = `${"😀".repeat(512)} second chunk ${"😀".repeat(1688)} ${phrase} ${"😀".repeat(1600)}`;

      const stored = await f.gw.api.sendBotMessage({
        botId: bot.id,
        clientRequestId: crypto.randomUUID(),
        text: old,
        attachmentIds: [attachment!.id],
      });

      const oldMessage = (await f.settled(bot.id)).messages.find((m) => m.text === old);
      expect(oldMessage?.attachments[0]?.id).toBe(attachment!.id);

      const latest = `${phrase} in the latest completed turn`;
      await f.send(bot.id, latest);
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");
      await f.send(bot.id, `${phrase} in the current turn\n${heldInput}`);
      const card = await pending(f, bot.id);
      const queued = await f.send(bot.id, `${phrase} in the next turn`);
      expect(await f.query("SELECT status FROM bot_turns WHERE id=$1", [queued.turnId])).toEqual([
        { status: "queued" },
      ]);

      const call = (args: JsonObject) => callHistory(f, bot.id, card.turnId, args);
      const query = phrase.toLowerCase();
      const first = historyResult(await call({ query, limit: 1 }));
      expect(first.messages.map((m) => m.text)).toEqual([latest]);
      const before = first.page.next_before;

      if (!before) throw new Error("Missing history cursor");
      const older = historyResult(await call({ query, limit: 1, before }));
      expect(older.page.next_before).toBeNull();
      expect(older.messages).toEqual([
        {
          id: oldMessage!.id,
          turn_id: stored.turnId,
          created_at: expect.any(String),
          role: "user",
          text: expect.stringContaining(phrase),
          text_truncated: true,
          source: { provider: "canopy", sender: "user" },
          attachments: [
            { id: attachment!.id, name: "notes.txt", size_bytes: data.length, mime_type: "text/plain", kind: "file" },
          ],
        },
      ]);
      const excerpt = older.messages[0]!.text;
      expect(Buffer.byteLength(excerpt)).toBeLessThanOrEqual(2048);
      expect(excerpt).not.toContain("�");
      const byId = historyResult(await call({ message_id: oldMessage!.id }));
      const offset = byId.page.next_offset;
      expect(byId.messages[0]?.text).toBe("😀".repeat(512));
      expect(offset).toBe(512);

      if (offset == null) throw new Error("Missing message continuation");
      expect(historyResult(await call({ message_id: oldMessage!.id, offset })).messages[0]?.text).toStartWith(
        " second chunk ",
      );
      expect(historyResult(await call({ has_attachments: true })).messages.map((m) => m.id)).toEqual([oldMessage!.id]);
      expect((await call({ query, has_attachments: true, before })).isError).toBe(true);

      await f.gw.api.answerBotApproval({ approvalId: card.id, approve: true, answer: "Continue" });
      expect(
        await eventually(
          () => f.query<{ status: string }>("SELECT status FROM bot_turns WHERE id=$1", [queued.turnId]),
          (rows) => rows[0]?.status === "completed",
        ),
      ).toEqual([{ status: "completed" }]);
    } finally {
      await f.close();
    }
  },
  30_000,
);

test.each(botTestDatabases)(
  "[%s] external history excludes other destinations and rechecks removed authors on later pages and replay",
  async (database) => {
    const telegram = telegramMessengerFixture();
    let now = Date.now() + 60_000;
    const f = await harnessBotsFor(database, { messengerTransport: telegram.transport, botClock: () => new Date(now) });

    try {
      const bot = await f.add(Provider.CODEX);

      const { account } = await f.gw.api.saveMessengerAccount({
        provider: "telegram",
        name: "History sources",
        botToken: telegramToken,
      });

      const group = -100200;
      const other = -100300;

      const { route } = await f.gw.api.saveBotMessengerRoute({
        route: {
          botId: bot.id,
          accountId: account!.id,
          channelIds: [String(group), String(other)],
          userIds: ["42", "43"],
          mentions: true,
          delivery: "reply",
        },
      });

      await f.send(bot.id, "bulletin private owner text");
      const ownerChat = await f.settled(bot.id);
      expect(ownerChat.messages.at(-1)?.text).toBe("FIXTURE_OK");
      const privateId = ownerChat.messages.find((message) => message.text === "bulletin private owner text")!.id;
      f.gw.core.messengers.start();

      async function receive(chat: number, from: number, text: string, root?: number) {
        const inbound = telegram.emit({
          chat,
          from,
          text,
          mention: true,
          ...(root && { replyTo: { id: root, from: 43 } }),
        });

        expect(await eventually(async () => telegram.acknowledged(inbound.updateId), Boolean)).toBe(true);
        now += 4000;
        await f.gw.core.messengers.tick();

        return inbound.messageId;
      }

      async function record(chat: number, from: number, text: string, root?: number) {
        const prior = telegram.sent.length;
        const id = await receive(chat, from, text, root);
        expect(
          await eventually(
            async () => telegram.sent.length,
            (count) => count === prior + 1,
          ),
        ).toBe(prior + 1);

        return id;
      }

      const oldest = "bulletin oldest allowed author";
      const removed = "bulletin author later removed";
      const newest = "bulletin newest allowed author";
      const root = await record(group, 43, oldest);
      await record(group, 42, removed, root);
      await record(group, 43, newest, root);
      await record(other, 43, "bulletin in the other subscribed group");
      await receive(group, 43, heldInput, root);
      const card = await pending(f, bot.id);
      const call = (args: JsonObject, callId?: string) => callHistory(f, bot.id, card.turnId, args, callId);
      const first = historyResult(await call({ query: "bulletin", limit: 1 }));
      expect(first.messages[0]?.text).toContain(newest);
      expect(first.messages[0]?.source).toMatchObject({
        provider: "telegram",
        account_id: account!.id,
        channel_id: String(group),
      });
      const before = first.page.next_before;

      if (!before) throw new Error("Missing history cursor");
      const secondPage = { query: "bulletin", limit: 1, before };
      const replayed = crypto.randomUUID();
      const lastAdmitted = historyResult(await call(secondPage, replayed)).messages[0]!;
      expect(lastAdmitted.text).toContain(removed);
      expect((await call({ message_id: privateId })).isError).toBe(true);

      await f.gw.api.saveBotMessengerRoute({ route: { ...route!, userIds: ["43"] } });
      const replay = historyResult(await call(secondPage, replayed));
      expect(replay.messages.map((m) => m.text)).toEqual([expect.stringContaining(oldest)]);
      expect(replay.page.next_before).toBeNull();
      expect(historyResult(await call(secondPage))).toEqual(replay);
      expect((await call({ message_id: lastAdmitted.id })).isError).toBe(true);

      await f.gw.api.answerBotApproval({ approvalId: card.id, approve: true, answer: "Continue" });
      expect(
        await eventually(
          () => f.query<{ status: string }>("SELECT status FROM bot_turns WHERE id=$1", [card.turnId]),
          (rows) => rows[0]?.status === "completed",
        ),
      ).toEqual([{ status: "completed" }]);
    } finally {
      await f.close();
      await telegram.close();
    }
  },
  30_000,
);
