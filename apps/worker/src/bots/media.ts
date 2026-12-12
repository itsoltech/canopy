import { dirname } from "node:path";
import type { InputAttachment, RunBotTurn } from "@canopy/contracts";
import { BOT_READ_ATTACHMENT_TOOL, type JsonValue, type ToolJsonSpec } from "@canopy/domain";
import { attachmentAudioType } from "@canopy/domain/attachment-preview";
import { AttachmentError, verifyAttachment } from "../attachments/files.ts";
import { mediaSpecs, readMedia } from "../media/index.ts";
import { jsonObject, jsonString } from "../providers/json.ts";

/** One authenticated MCP instance per turn. Never accept a path, even inside the bot's own storage. */
export function botMedia(input: RunBotTurn, signal: AbortSignal) {
  const verified = new Map<string, InputAttachment>();
  let audio = false;
  let tools: ToolJsonSpec[] = [];

  return {
    get audio() {
      return audio;
    },
    configure(modalities: readonly string[]) {
      verified.clear();
      tools = [];
      audio = modalities.includes("audio");

      if (!input.files || !input.tools.some((t) => !t.accountId && t.name === BOT_READ_ATTACHMENT_TOOL)) return;
      const video = input.attachments.some((a) => a.kind === "video");
      const frames = video && modalities.includes("image");
      const sound = audio && (video || input.attachments.some((a) => a.kind === "file" && attachmentAudioType(a)));

      if (!frames && !sound) return;
      tools = mediaSpecs(audio, "ID of a media attachment from the current message.").filter(
        (spec) => (frames || spec.name !== "view_video") && !input.tools.some((t) => t.name === spec.name),
      );
    },
    tools: () => tools,
    register(attachment: InputAttachment) {
      if (!tools.length) return false;

      if (attachment.kind !== "video" && !(audio && attachment.kind === "file" && attachmentAudioType(attachment)))
        return false;
      verified.set(attachment.attachmentId, attachment);

      return true;
    },
    async read(name: string, args: JsonValue) {
      signal.throwIfAborted();
      const params = jsonObject(args);
      const attachment = verified.get(jsonString(params?.["path"]));

      if (!attachment || !tools.some((spec) => spec.name === name))
        throw new Error("Choose a media attachment ID from the current message.");
      const cwd = dirname(attachment.path);

      const result = await readMedia(name, { ...params, path: attachment.path }, { cwd, roots: [cwd] }, audio, (data) =>
        verifyAttachment(attachment, data),
      ).catch((error) => {
        if (error instanceof AttachmentError) throw new Error("The attachment no longer matches the original upload.");

        if (!Bun.which("ffprobe") || (name !== "media_info" && !Bun.which("ffmpeg")))
          throw new Error("Install FFmpeg and ffprobe on the worker to inspect this recording.");
        throw new Error("Could not read the selected attachment. Check the format and time range.");
      });

      signal.throwIfAborted();

      return result;
    },
  };
}

export type BotMedia = ReturnType<typeof botMedia>;
