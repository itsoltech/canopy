import { expect, test } from "bun:test";
import { create, fromBinary } from "@bufbuild/protobuf";
import { AgentToolCallSchema, CommandSchema, Provider } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases, harnessBotsFor } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

type Fixture = Awaited<ReturnType<typeof harnessBotsFor>>;

const name = "read_conversation_history";
const heldInput = 'TOOL:ask_user\nARGS:{"question":"Continue testing?"}';
const heldApproval = 'TOOL:create_bot\nARGS:{"name":"Unapproved helper"}';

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
      await f.send(bot.id, `${phrase} in the current turn\n${heldApproval}`);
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

      await f.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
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

      await receive(group, 43, heldInput, root);
      const next = await pending(f, bot.id);
      expect(next.turnId).not.toBe(card.turnId);
      const history = (args: JsonObject, callId?: string) => callHistory(f, bot.id, next.turnId, args, callId);
      const config = (await f.gw.api.getBot({ botId: bot.id })).bot!.configuration!;
      const ownerMessage = { message_id: privateId };
      const privateRead = crypto.randomUUID();
      const publicRead = crypto.randomUUID();
      const sourceMessage = { message_id: replay.messages[0]!.id };

      expect(historyResult(await history(sourceMessage, publicRead)).messages[0]?.text).toContain(oldest);
      expect((await history(ownerMessage)).isError).toBe(true);
      await f.gw.api.updateBot({ botId: bot.id, configuration: { ...config, trustedRunPermissions: true } });
      expect(historyResult(await history(ownerMessage, privateRead)).messages[0]?.text).toBe(
        "bulletin private owner text",
      );

      await f.gw.api.updateBot({ botId: bot.id, configuration: { ...config, trustedRunPermissions: false } });
      expect((await history(ownerMessage, privateRead)).isError).toBe(true);
      expect((await history(sourceMessage, publicRead)).isError).toBe(true);
    } finally {
      await f.close();
      await telegram.close();
    }
  },
  30_000,
);

test.each(botTestDatabases)(
  "[%s] paged operation reads and an offline rebuild reflect a reminder cancellation without rescheduling",
  async (database) => {
    const f = await harnessBotsFor(database);

    try {
      const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");
      await f.send(bot.id, heldApproval);
      const card = await pending(f, bot.id);

      const call = (toolName: string, args: JsonObject) =>
        f.gw.core.bots.harnessTools.handle(
          create(AgentToolCallSchema, {
            callId: crypto.randomUUID(),
            threadId: bot.id,
            botId: bot.id,
            turnId: card.turnId,
            toolName,
            argumentsJson: JSON.stringify(args),
          }),
          f.workerId,
        );

      const runAt = new Date(Date.now() + 3_600_000).toISOString();
      const prompt = "sensitive reminder contents";
      const ids: string[] = [];

      for (let suffix = 0; suffix < 9; suffix++) {
        const result = await call("schedule_wakeup", { run_at: runAt, prompt: prompt + suffix });
        expect(result.isError).toBe(false);
        ids.push(
          Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ schedule_id: Schema.String })))(result.resultJson)
            .schedule_id,
        );
      }

      const parseReceipts = Schema.decodeSync(
        Schema.fromJsonString(
          Schema.Struct({
            operations: Schema.Array(
              Schema.Struct({ operation_id: Schema.String, outcome: Schema.String, cancelled: Schema.Boolean }),
            ),
            page: Schema.Struct({ next_before: Schema.NullOr(Schema.String) }),
          }),
        ),
      );

      const page = async (before?: string) => {
        const result = await call("read_bot_operation", { turn_id: card.turnId, limit: 5, ...(before && { before }) });
        expect(result.isError).toBe(false);
        expect(result.resultJson).not.toContain(prompt);

        return parseReceipts(result.resultJson);
      };

      const first = await page();
      const cursor = first.page.next_before;

      if (!cursor) throw new Error("Missing operation cursor");
      const second = await page(cursor);
      expect(second.page.next_before).toBeNull();
      expect([...first.operations, ...second.operations]).toEqual(
        ids
          .sort()
          .reverse()
          .map((operation_id) => ({ operation_id, outcome: "performed", cancelled: false })),
      );
      expect((await call("read_bot_operation", { turn_id: card.turnId, limit: 21 })).isError).toBe(true);
      await f.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
      await f.settled(bot.id);
      const oldest = ids.at(-1)!;

      for (const reminderId of ids.slice(0, -1)) await f.gw.api.cancelBotReminder({ botId: bot.id, reminderId });
      await f.disconnect();
      const queued = await f.send(bot.id, "Check my reminders");

      const [old] = await eventually(
        () =>
          f.query<{ id: string; payload: Uint8Array }>(
            "SELECT c.id,c.payload FROM bot_harness_turns h JOIN worker_commands c ON c.id=h.command_id WHERE h.turn_id=$1",
            [queued.turnId],
          ),
        (rows) => rows.length === 1,
      );

      expect(old).toBeDefined();
      const kind = fromBinary(CommandSchema, old!.payload).kind;

      if (kind.case !== "runBotTurn") throw new Error("Missing bot command");

      const history = Schema.decodeSync(
        Schema.fromJsonString(
          Schema.Array(
            Schema.Struct({
              kind: Schema.optionalKey(Schema.String),
              text: Schema.String,
            }),
          ),
        ),
      )(kind.value.historyJson);

      const evidence = history.find((entry) => entry.kind === "bot_operations")?.text;

      if (!evidence) throw new Error("Missing recovery evidence");

      const records = Schema.decodeSync(
        Schema.fromJsonString(Schema.Array(Schema.Struct({ operation_id: Schema.String }))),
      )(evidence);

      expect(records.map((row) => row.operation_id)).toEqual([oldest, ...ids.slice(0, 7)]);
      await f.gw.api.cancelBotReminder({ botId: bot.id, reminderId: oldest });
      await f.reconnect();
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");
      expect(await f.query("SELECT result->>'errorCode' AS error FROM worker_commands WHERE id=$1", [old!.id])).toEqual(
        [{ error: "BOT_HISTORY_CHANGED" }],
      );

      const reminders = await f.query<{ id: string; cancelled: boolean | number }>(
        "SELECT id,cancelled FROM bot_wakeups WHERE bot_id=$1 ORDER BY id DESC",
        [bot.id],
      );

      expect(reminders.map((r) => [r.id, Boolean(r.cancelled)])).toEqual(ids.map((id) => [id, true]));
    } finally {
      await f.close();
    }
  },
  30_000,
);
