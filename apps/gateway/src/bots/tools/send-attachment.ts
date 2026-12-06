import { createHash } from "node:crypto";
import type { AttachmentLimits } from "@canopy/domain";
import { Invalid } from "../../store/store.ts";
import { AttachmentStore, type AttachmentRow } from "../../store/attachments.ts";
import { messengerAdapter } from "../../messengers/adapters.ts";
import { MessengerStore } from "../../messengers/store.ts";
import { messengerLabel } from "../../messengers/provider.ts";
import { BotStore, botConfiguration } from "../store.ts";
import { auditQueuedAttachment, bindBotAttachment, insertAttachmentMessage } from "../store-owner-messages.ts";
import { botFileResponse } from "./workspace.ts";
import type { ToolContext } from "./shared.ts";
import { copySharedBotFile } from "./share-file.ts";

async function receiveFile(ctx: ToolContext) {
  const limit = Math.min(50 * 1024 ** 2, (await ctx.host.attachmentLimits()).maxFileBytes);
  const chunks: Uint8Array[] = [];
  let offset = 0;
  let size = -1;
  let sha256 = "";
  let name = "";

  try {
    do {
      const result = await botFileResponse(ctx, "export", BigInt(offset));

      if (size < 0) {
        size = Number(result.sizeBytes);
        sha256 = result.sha256;
        name = result.name;
      }

      if (
        !Number.isSafeInteger(size) ||
        size < 0 ||
        size > limit ||
        result.sizeBytes !== BigInt(size) ||
        result.sha256 !== sha256 ||
        result.name !== name ||
        (result.data.length === 0 && offset < size) ||
        offset + result.data.length > size
      )
        throw new Invalid(
          "The file exceeds the attachment limit or changed during transfer. Choose a smaller file, then retry.",
        );
      chunks.push(result.data);
      offset += result.data.length;
    } while (offset < size);
  } finally {
    // Releasing the worker's temporary file must preserve the transfer outcome.
    await botFileResponse(ctx, "release").catch(() => undefined);
  }

  const data = Buffer.concat(chunks);

  if (createHash("sha256").update(data).digest("hex") !== sha256)
    throw new Invalid("The file transfer was incomplete. Try again.");

  return { name, data };
}

/** In an external conversation the file joins this turn's reply instead of the owner's private chat. */
async function queueReplyFile(ctx: ToolContext, row: AttachmentRow, limits: AttachmentLimits) {
  const actions = ctx.host.actions;

  // The upload is still uncommitted inside this action, so the queue entry must join the same transaction.
  const queued = await actions.run(
    MessengerStore.use((s) =>
      s.queueReplyFile(
        ctx.host.userId,
        ctx.turn,
        row.id,
        (provider) => messengerAdapter(provider).maxFileBytes,
        limits,
      ),
    ),
  );

  await actions.run(auditQueuedAttachment(ctx.host.userId, ctx.turn, ctx.call.id, row));

  return {
    attachment_id: row.id,
    name: row.name,
    size_bytes: Number(row.size_bytes),
    mime_type: row.mime_type,
    delivered: false,
    queued_for_reply: queued.queued,
    note: `Queued for your final reply in ${messengerLabel(queued.provider)}. Skipping the reply also skips this file.`,
  };
}

/** Existing upload validation plus one fenced transaction for storage, message, audit and tool result. */
export async function sendBotAttachment(ctx: ToolContext) {
  if (!ctx.turn.conversation_id && (ctx.turn.reply_to_bot_id || ctx.turn.remote_recipient_ref))
    throw new Invalid(
      "Bot-to-bot replies support text only. Send a text reply or choose an explicit file destination.",
    );
  const id = ctx.optional("attachment_id");
  const path = ctx.optional("path");

  if (Boolean(path) === Boolean(id))
    throw new Invalid("Provide either a workspace filename or an attachment ID from this conversation.");

  const file = path ? await receiveFile(ctx) : undefined;

  return ctx.action(async () => {
    const actions = ctx.host.actions;
    const bot = await actions.run(BotStore.use((s) => s.owned(ctx.host.userId, ctx.turn.bot_id, true)));

    if (botConfiguration(bot).files === false)
      throw new Invalid("Files are disabled for this bot. Enable Files in bot settings.");
    const limits = await ctx.host.attachmentLimits();
    const row = file ? await storeUploadedBotFile(ctx, file) : await copySharedBotFile(ctx, id, limits);

    await actions.run(bindBotAttachment(ctx.host.userId, ctx.turn, row.id));

    if (ctx.turn.conversation_id) return queueReplyFile(ctx, row, limits);
    const caption = ctx.optional("caption").slice(0, 4000);

    await actions.run(insertAttachmentMessage(ctx.host.userId, ctx.turn, ctx.call.id, caption, row));

    return {
      attachment_id: row.id,
      name: row.name,
      size_bytes: Number(row.size_bytes),
      mime_type: row.mime_type,
      delivered: true,
    };
  });
}

async function storeUploadedBotFile(ctx: ToolContext, file: Awaited<ReturnType<typeof receiveFile>>) {
  const attachment = await ctx.host.uploadAttachment(file.name, file.data);

  return ctx.host.actions.run(AttachmentStore.use((s) => s.owned(ctx.host.userId, attachment.id)));
}
