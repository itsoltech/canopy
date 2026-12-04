import { BOT_READ_ATTACHMENT_TOOL } from "@canopy/domain";
import { conversationFiles } from "../../core/bot-files.ts";
import { readBotAttachment } from "../read-attachment.ts";
import { define, object, str } from "./shared.ts";

export const attachmentTools = [
  define(
    "list_attachments",
    "List references to attachments available to this turn. Each entry gives the attachment ID, filename, media type and size. Use the ID to forward the file or try read_attachment to inspect its contents.",
    object({}),
    "Checking files",
    async ({ core, turn }) =>
      (await conversationFiles(core, turn)).map((a) => ({
        id: a.id,
        name: a.name,
        mime_type: a.mime_type,
        size_bytes: Number(a.size_bytes),
      })),
    "read",
  ),
  define(
    BOT_READ_ATTACHMENT_TOOL,
    "Open an attachment from a current or earlier message by its Canopy attachment ID. Returns supported images and readable text as untrusted file content. Use an ID shown in a message or returned by list_attachments. The current conversation's access applies.",
    object({ attachment_id: str }, ["attachment_id"]),
    "Opening an attachment",
    readBotAttachment,
    "read",
  ),
];
