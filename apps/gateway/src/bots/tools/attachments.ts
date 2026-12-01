import { conversationFiles } from "../../core/bot-files.ts";
import { define, object } from "./shared.ts";

export const attachmentTools = [
  define(
    "list_attachments",
    "List attachments you can use in this turn, including files already shared through the bot's connected chats when accessible. Each entry gives the attachment ID, filename, media type and size. Use its ID to forward the file.",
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
];
