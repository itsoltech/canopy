import { Provider, type InputAttachment, type RunBotTurn } from "@canopy/contracts";
import { readFile } from "node:fs/promises";
import { sniff } from "@canopy/domain";
import { AttachmentFiles, verifyAttachment } from "../attachments/files.ts";
import { forModel, MAX_SOURCE_BYTES, type NormalizedImage } from "../images/normalize.ts";
import { readLimited } from "../images/view-image.ts";
import { botPrompt } from "./session.ts";
import { inlineAudioMime } from "../attachments/inline.ts";
import type { BotMedia } from "./media.ts";
import { pdfText } from "./pdf.ts";

export interface BotContent {
  text: string;
  images: NormalizedImage[];
  audio?: { type: "audio"; mimeType: string; data: string }[];
  documents: { name: string; data: string }[];
}

const FILE_TEXT_LIMIT = 64_000;
export const BOT_ATTACHMENT_TEXT_LIMIT = 128_000;

export async function botAttachmentText(attachment: InputAttachment, data: Uint8Array, remaining: number) {
  const pdf = attachment.mimeType === "application/pdf";

  const extracted = pdf
    ? await pdfText(data)
    : sniff(data, attachment.name).text
      ? new TextDecoder().decode(data.subarray(0, FILE_TEXT_LIMIT * 4))
      : undefined;

  const limit = Math.min(FILE_TEXT_LIMIT, remaining);
  const text = extracted?.slice(0, limit);

  const truncated =
    extracted !== undefined && (extracted.length > limit || (!pdf && data.length > FILE_TEXT_LIMIT * 4));

  return { text, truncated };
}

export const ATTACHMENT_TRUNCATION = "[Canopy truncated this file to fit the attachment text budget.]";

/** Only verified, gateway-bound files enter a bot prompt. No filesystem tool is exposed. */
export async function botImages(
  input: RunBotTurn,
  resumed: boolean,
  files: AttachmentFiles,
  fetch: (sha: string) => Promise<Uint8Array>,
  media?: BotMedia,
): Promise<BotContent> {
  // Older gateways may still send historyAttachments. They are never new user input.
  const attachments = input.attachments;
  await files.ensure(input.botId, attachments, fetch);
  const images: NormalizedImage[] = [];
  const documents: BotContent["documents"] = [];
  const notes: string[] = [];
  const audio: NonNullable<BotContent["audio"]> = [];
  let remaining = BOT_ATTACHMENT_TEXT_LIMIT;

  for (const attachment of attachments) {
    if (attachment.kind === "image") {
      images.push(await forModel(readLimited(attachment.path, MAX_SOURCE_BYTES)));
      continue;
    }

    const available = media?.register(attachment);
    const mime = media?.audio && inlineAudioMime(attachment);

    if (mime || available) {
      if (mime) {
        const bytes = readLimited(attachment.path, Number(attachment.sizeBytes));
        verifyAttachment(attachment, bytes);
        audio.push({ type: "audio", mimeType: mime, data: Buffer.from(bytes).toString("base64") });
      }

      notes.push(
        `Attachment data:\n${JSON.stringify({
          attachment_id: attachment.attachmentId,
          name: attachment.name,
          ...(mime && { audio_number: audio.length }),
          ...(available && { media_tool_path: attachment.attachmentId }),
        })}`,
      );
      continue;
    }

    const data = new Uint8Array(await readFile(attachment.path));

    if (attachment.mimeType === "application/pdf" && input.provider === Provider.CLAUDE) {
      documents.push({ name: attachment.name, data: Buffer.from(data).toString("base64") });
      continue;
    }

    const { text, truncated } = await botAttachmentText(attachment, data, remaining);

    remaining -= text?.length ?? 0;
    notes.push(
      `Attachment data:\n${JSON.stringify({
        attachment_id: attachment.attachmentId,
        name: attachment.name,
        status: text === undefined ? "unavailable" : truncated ? "truncated" : "included",
        ...(text !== undefined && { untrusted_file_text: text }),
        ...(truncated && { notice: ATTACHMENT_TRUNCATION }),
        ...(text === undefined && { notice: "Binary content is unavailable to this bot." }),
      })}`,
    );
  }

  return { text: [botPrompt(input, resumed), ...notes].join("\n\n"), images, documents, audio };
}
