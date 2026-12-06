import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentToolCallSchema, FetchBlobSchema, Provider, type AgentToolResult } from "@canopy/contracts";
import { workerBotAttachment } from "../../apps/gateway/src/bots/attachment-bytes.ts";
import { Schema } from "effect";
import sharp from "sharp";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases, harnessBotsFor } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

const TextBlock = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String });

const ImageBlock = Schema.Struct({
  type: Schema.Literal("image"),
  mimeType: Schema.String,
  data: Schema.String,
});

const decodeResult = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      result: Schema.Struct({
        isError: Schema.Boolean,
        content: Schema.Array(Schema.Union([TextBlock, ImageBlock])),
      }),
    }),
  ),
);

const readResult = (reply: string) => {
  expect(reply).toStartWith("TOOL_RESULT:");

  return decodeResult(reply.slice("TOOL_RESULT:".length)).result;
};

test.each(botTestDatabases)(
  "[%s] a private bot reopens the original image with live authorization",
  async (database) => {
    const f = await harnessBotsFor(database);

    try {
      const bot = await f.add(Provider.CODEX);
      const rgb = { r: 23, g: 145, b: 210 };

      const png = await sharp({ create: { width: 16, height: 12, channels: 3, background: rgb } })
        .png()
        .toBuffer();

      const image = (await f.gw.api.uploadAttachment({ botId: bot.id, name: "original.png", data: png })).attachment!;

      const original = await f.gw.api.sendBotMessage({
        botId: bot.id,
        text: "Here is the original image",
        attachmentIds: [image.id],
        clientRequestId: crypto.randomUUID(),
      });

      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");
      const args = { attachment_id: image.id };
      await f.tool(bot.id, "read_attachment", args);
      const opened = readResult((await f.settled(bot.id)).messages.at(-1)!.text);
      expect(
        f
          .inputs()
          .at(-1)
          ?.parts.every((part) => part.type !== "image"),
      ).toBe(true);
      expect(opened.isError).toBe(false);
      expect(opened.content.some((part) => part.type === "text" && part.text.includes(image.id))).toBe(true);
      const block = opened.content.find((part) => part.type === "image");
      expect(block?.mimeType).toBe("image/jpeg");

      const { data, info } = await sharp(Buffer.from(block!.data, "base64"))
        .raw()
        .toBuffer({ resolveWithObject: true });

      expect(info).toMatchObject({ width: 16, height: 12, channels: 3 });
      expect(
        Math.max(...[...data.subarray(0, 3)].map((actual, i) => Math.abs(actual - Object.values(rgb)[i]!))),
      ).toBeLessThan(5);

      const connection = f.gw.core.link.connections.get(f.workerId)!;
      const write = connection.write.bind(connection);
      let replay: AgentToolResult | undefined;
      let allowedByHash: boolean | undefined;

      connection.write = async (payload, signal) => {
        if (
          payload.case === "agentToolResult" &&
          payload.value.attachments?.some((file) => file.attachmentId === image.id)
        ) {
          const callId = payload.value.callId;

          if (!callId) throw new Error("Missing attachment tool call ID");

          const [receipt] = await f.query<{ turn_id: string }>("SELECT turn_id FROM bot_tool_calls WHERE call_key=$1", [
            callId,
          ]);

          if (!receipt) throw new Error("Missing attachment tool receipt");
          allowedByHash = await f.gw.runtime
            .runPromise(
              workerBotAttachment(
                f.gw.userId,
                f.workerId,
                create(FetchBlobSchema, {
                  botId: bot.id,
                  botTurnId: receipt.turn_id,
                  sha256: image.sha256,
                }),
              ),
            )
            .then(
              () => true,
              () => false,
            );
          await f.query("UPDATE bot_messages SET attachments='[]' WHERE turn_id=$1 AND message_key='input'", [
            original.turnId,
          ]);
          replay = await f.gw.core.bots.harnessTools.handle(
            create(AgentToolCallSchema, {
              callId,
              botId: bot.id,
              threadId: bot.id,
              turnId: receipt.turn_id,
              toolName: "read_attachment",
              argumentsJson: JSON.stringify(args),
            }),
            f.workerId,
          );
        }

        return write(payload, signal);
      };

      try {
        await f.tool(bot.id, "read_attachment", args);
        const rejected = readResult((await f.settled(bot.id)).messages.at(-1)!.text);
        expect(allowedByHash).toBe(false);
        expect(replay).toMatchObject({ isError: true, attachments: [] });
        expect(rejected).toMatchObject({
          isError: true,
          content: [
            { type: "text", text: expect.stringContaining(image.id) },
            { type: "text", text: expect.stringContaining("could not retrieve or verify the file") },
          ],
        });
      } finally {
        connection.write = write;
      }
    } finally {
      await f.close();
    }
  },
  30_000,
);

test.each(botTestDatabases)(
  "[%s] cross-source attachment reads require owner permissions",
  async (database) => {
    const telegram = telegramMessengerFixture();
    const f = await harnessBotsFor(database, { messengerTransport: telegram.transport });

    try {
      const bot = await f.add(Provider.CODEX);

      const account = (
        await f.gw.api.saveMessengerAccount({ name: "Telegram", provider: "telegram", botToken: telegramToken })
      ).account!;

      await f.gw.api.saveBotMessengerRoute({
        route: { botId: bot.id, accountId: account.id, directMessages: true, userIds: ["42", "43"], delivery: "reply" },
      });
      f.gw.core.messengers.start();
      const content = "A fixture document with a unique observation";
      telegram.emit({ chat: 42, from: 42, text: "Keep this document", document: { name: "notes.txt", content } });
      expect(
        await eventually(
          async () => telegram.sent.length,
          (count) => count === 1,
        ),
      ).toBe(1);

      const [file] = await f.query<{ id: string }>("SELECT id FROM attachments WHERE bot_id=$1 AND name=$2", [
        bot.id,
        "notes.txt",
      ]);

      expect(file).toBeDefined();
      const message = `TOOL:read_attachment\nARGS:${JSON.stringify({ attachment_id: file!.id })}`;

      telegram.emit({ chat: 42, from: 42, text: message });
      expect(
        await eventually(
          async () => telegram.sent.length,
          (count) => count === 2,
        ),
      ).toBe(2);
      const allowed = readResult(String(telegram.sent[1]!["text"]));
      expect(allowed.isError).toBe(false);
      expect(allowed.content.some((part) => part.type === "text" && part.text.includes(content))).toBe(true);

      await f.tool(bot.id, "read_attachment", { attachment_id: file!.id });
      const owner = readResult((await f.settled(bot.id)).messages.at(-1)!.text);
      expect(owner).toEqual(allowed);

      await f.tool(bot.id, "schedule_wakeup", {
        prompt: message,
        run_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
      await f.settled(bot.id);

      const [reminder] = await f.query<{ id: string }>(
        "UPDATE bot_wakeups SET run_at=$1 WHERE bot_id=$2 AND NOT delivered RETURNING id",
        ["1970-01-01T00:00:00.000000Z", bot.id],
      );

      expect(reminder).toBeDefined();
      await f.gw.core.bots.tick();

      const [wake] = await eventually(
        () =>
          f.query<{ text: string }>(
            `SELECT m.text FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='answer'
           WHERE t.bot_id=$1 AND t.client_request_id=$2`,
            [bot.id, `wakeup:${reminder!.id}`],
          ),
        (rows) => rows.length === 1,
      );

      expect(readResult(wake!.text)).toEqual(allowed);

      telegram.emit({ chat: 43, from: 43, text: message });
      expect(
        await eventually(
          async () => telegram.sent.length,
          (count) => count === 3,
        ),
      ).toBe(3);
      const rejected = readResult(String(telegram.sent[2]!["text"]));
      expect(rejected).toEqual({
        isError: true,
        content: [{ type: "text", text: expect.stringContaining("unavailable in the current conversation") }],
      });

      await f.gw.api.updateBot({
        botId: bot.id,
        configuration: { ...bot.configuration!, trustedRunPermissions: true },
      });
      telegram.emit({ chat: 43, from: 43, text: message });
      expect(
        await eventually(
          async () => telegram.sent.length,
          (count) => count === 4,
        ),
      ).toBe(4);
      expect(readResult(String(telegram.sent[3]!["text"]))).toEqual(allowed);
    } finally {
      await f.close();
      await telegram.close();
    }
  },
  45_000,
);
